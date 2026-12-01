import "server-only";
import { prisma } from "./prisma";
import { notificar } from "./notify";
import { num, r2, sol } from "./money";
import { horaActualHHMM, hoyISO, isoAFecha } from "./dates";
import { detectarBanco, type AppBanco, type MetodoDigital } from "./parser-avisos";

/**
 * Verificación de pagos digitales (Yape, Plin, transferencia).
 *
 * Dos piezas se cruzan y pueden llegar en cualquier orden:
 *  - Declaración del cajero → Pago POR_VERIFICAR (no descuenta saldo).
 *  - Evidencia del banco (celular verificador o correo confiable) →
 *    confirma la declaración, o queda como Pago PENDIENTE sin venta
 *    (dinero recibido) hasta que el cajero declare o alguien lo asigne.
 * Solo los pagos CONFIRMADO cuentan para el saldo de la venta.
 */

export const METODOS_DIGITALES = ["YAPE", "PLIN", "TRANSFERENCIA"] as const;

export function esMetodoDigital(m: string): m is MetodoDigital {
  return (METODOS_DIGITALES as readonly string[]).includes(m);
}

/** Margen entre la declaración del cajero y el aviso del banco. */
const VENTANA_MS = 3 * 60 * 60 * 1000;

/** Recalcula a_cuenta / saldo / estado a partir de los pagos confirmados. */
export async function recalcularVenta(ventaId: number) {
  const venta = await prisma.venta.findUnique({ where: { id: ventaId } });
  if (!venta) return null;
  const suma = await prisma.pago.aggregate({
    where: { ventaId, estado: "CONFIRMADO" },
    _sum: { monto: true },
  });
  const pagado = num(suma._sum.monto);
  const total = num(venta.total);
  const saldo = r2(Math.max(total - pagado, 0));
  const estado = pagado <= 0 ? "PENDIENTE" : saldo <= 0 ? "PAGADO" : "PARCIAL";
  return prisma.venta.update({
    where: { id: ventaId },
    data: { aCuenta: pagado, saldo, estado },
    include: { marca: true, repartidor: true, cliente: true },
  });
}

/** Suma de lo declarado por el cajero que aún espera el aviso del banco. */
export async function montoPorVerificar(ventaId: number): Promise<number> {
  const s = await prisma.pago.aggregate({
    where: { ventaId, estado: "POR_VERIFICAR" },
    _sum: { monto: true },
  });
  return num(s._sum.monto);
}

function palabras(t: string | null | undefined): Set<string> {
  return new Set(
    (t ?? "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .split(/[^a-zñ]+/)
      .filter((w) => w.length >= 3),
  );
}

/** ¿El nombre del pagador comparte alguna palabra con el cliente de la venta? */
function nombreCoincide(pagador: string | null, cliente: string | null): boolean {
  if (!pagador || !cliente) return false;
  const a = palabras(pagador);
  for (const w of palabras(cliente)) if (a.has(w)) return true;
  return false;
}

/**
 * Código de seguridad de Yape: si los dos lados lo tienen, deben coincidir.
 * Devuelve 2 si coinciden, 1 si falta en alguno, 0 si son distintos.
 */
function puntajeCodigo(a: string | null | undefined, b: string | null | undefined): 0 | 1 | 2 {
  if (!a || !b) return 1;
  return a === b ? 2 : 0;
}

function unirNota(nota: string | null, extra: string): string {
  return nota ? `${nota} · ${extra}` : extra;
}

export type Evidencia = {
  app: AppBanco | null; // banco / app que avisó: empareja celular ↔ correo de la misma cuenta
  monto: number;
  metodo: MetodoDigital;
  etiqueta: string; // "Yape", "Plin · Interbank", "Correo Yape"
  pagador: string | null;
  referencia: string | null;
  codigo: string | null; // código de seguridad de Yape
  recibidoEn: Date;
  origen: "CELULAR" | "IMAP";
};

/** Margen entre el aviso del celular y el correo de la misma operación. */
const VENTANA_GEMELO_MS = 15 * 60 * 1000;

/**
 * Pago ya respaldado por el OTRO canal (celular ↔ correo) que corresponde a
 * esta misma operación (mismo banco/app, mismo monto, ±15 min). Cada pago se
 * empareja con un solo aviso de cada canal: dos pagos reales del mismo monto
 * siguen contando como dos.
 */
async function buscarGemelo(
  e: Evidencia,
): Promise<{ id: number; ventaId: number | null; referencia: string | null } | null> {
  if (!e.app) return null; // sin saber el banco no se puede afirmar que es la misma operación
  const t = e.recibidoEn.getTime();
  const desde = new Date(t - VENTANA_GEMELO_MS);
  const hasta = new Date(t + VENTANA_GEMELO_MS);

  // pagoId → pagador visto por el otro canal
  const otros = new Map<number, string | null>();
  let reclamados: Set<number>;
  if (e.origen === "IMAP") {
    const avisos = await prisma.avisoPago.findMany({
      where: { app: e.app, monto: e.monto, recibidoEn: { gte: desde, lte: hasta }, pagoId: { not: null } },
      orderBy: { recibidoEn: "asc" },
      select: { pagoId: true, pagador: true },
    });
    for (const a of avisos) otros.set(a.pagoId!, a.pagador);
    const ya = await prisma.emailProcesado.findMany({
      where: { pagoId: { in: [...otros.keys()] } },
      select: { pagoId: true },
    });
    reclamados = new Set(ya.map((x) => x.pagoId!));
  } else {
    const correos = await prisma.emailProcesado.findMany({
      where: { monto: e.monto, createdAt: { gte: desde, lte: hasta }, pagoId: { not: null } },
      orderBy: { createdAt: "asc" },
      select: { pagoId: true, pagador: true, remitente: true, asunto: true, crudo: true },
    });
    for (const c of correos) {
      // Mismo criterio que al leer el correo: remitente/asunto primero, cuerpo después.
      const banco = detectarBanco(`${c.remitente ?? ""} ${c.asunto ?? ""}`) ?? detectarBanco(c.crudo ?? "");
      if (banco?.app === e.app) otros.set(c.pagoId!, c.pagador);
    }
    const ya = await prisma.avisoPago.findMany({
      where: { pagoId: { in: [...otros.keys()] } },
      select: { pagoId: true },
    });
    reclamados = new Set(ya.map((x) => x.pagoId!));
  }

  const libres = [...otros.keys()].filter((id) => !reclamados.has(id));
  if (!libres.length) return null;
  // Solo evidencia confiable (un correo sin remitente verificado no cuenta).
  const pagos = await prisma.pago.findMany({
    where: { id: { in: libres }, verificadoEn: { not: null } },
    select: { id: true, ventaId: true, referencia: true },
  });
  for (const id of libres) {
    const p = pagos.find((x) => x.id === id);
    if (!p) continue;
    const otro = otros.get(id) ?? null;
    // Si ambos canales traen nombre, deben coincidir.
    if (e.pagador && otro && !nombreCoincide(e.pagador, otro)) continue;
    return p;
  }
  return null;
}

export type ResultadoEvidencia = {
  resultado: "CONCILIADO" | "SIN_VENTA" | "DUPLICADO";
  pagoId: number;
  ventaId: number | null;
};

/**
 * Registra dinero que el banco confirma haber recibido. Si hay una
 * declaración del cajero que calce, la confirma; si no, lo deja como
 * dinero recibido sin venta.
 */
export async function registrarEvidencia(e: Evidencia): Promise<ResultadoEvidencia> {
  // Mismo número de operación ya registrado por otra vía (correo + celular).
  if (e.referencia) {
    const previo = await prisma.pago.findFirst({
      // verificadoEn marca todo pago respaldado por el banco, incluido el que
      // confirmó una declaración del cajero (que conserva origen MANUAL).
      where: { referencia: e.referencia, monto: e.monto, verificadoEn: { not: null } },
      select: { id: true, ventaId: true },
    });
    if (previo) return { resultado: "DUPLICADO", pagoId: previo.id, ventaId: previo.ventaId };
  }

  // La misma operación llega por correo Y por el celular: se empareja 1 a 1 antes de
  // buscar declaraciones, o confirmaría una segunda venta del mismo monto.
  const gemelo = await buscarGemelo(e);
  if (gemelo) {
    if (e.referencia && !gemelo.referencia) {
      await prisma.pago.update({ where: { id: gemelo.id }, data: { referencia: e.referencia } });
    }
    return { resultado: "DUPLICADO", pagoId: gemelo.id, ventaId: gemelo.ventaId };
  }

  const t = e.recibidoEn.getTime();
  const candidatos = await prisma.pago.findMany({
    where: {
      estado: "POR_VERIFICAR",
      metodo: { in: [...METODOS_DIGITALES] }, // Yape y Plin son interoperables: no se exige el mismo método
      monto: e.monto,
      createdAt: { gte: new Date(t - VENTANA_MS), lte: new Date(t + VENTANA_MS) },
    },
    include: { venta: { select: { id: true, clienteNombre: true } } },
    orderBy: { createdAt: "asc" },
  });

  // Un código de seguridad distinto descarta al candidato: es otra operación
  // (o una captura que no corresponde a este pago).
  const compatibles = candidatos.filter((c) => puntajeCodigo(e.codigo, c.codigoSeguridad) > 0);

  // Primero el mismo código; luego los que coinciden por nombre; luego el más antiguo.
  compatibles.sort(
    (a, b) =>
      puntajeCodigo(e.codigo, b.codigoSeguridad) - puntajeCodigo(e.codigo, a.codigoSeguridad) ||
      Number(nombreCoincide(e.pagador, b.venta?.clienteNombre ?? null)) -
        Number(nombreCoincide(e.pagador, a.venta?.clienteNombre ?? null)),
  );

  for (const c of compatibles) {
    // Reclamo atómico: si otro aviso simultáneo lo tomó, se pasa al siguiente.
    const { count } = await prisma.pago.updateMany({
      where: { id: c.id, estado: "POR_VERIFICAR" },
      data: {
        estado: "CONFIRMADO",
        verificadoEn: new Date(),
        aplicadoEn: new Date(),
        referencia: c.referencia ?? e.referencia,
        codigoSeguridad: c.codigoSeguridad ?? e.codigo,
        pagador: e.pagador ?? c.pagador,
        nota: unirNota(c.nota, `Verificado con aviso de ${e.etiqueta}`),
      },
    });
    if (count !== 1) continue;

    if (c.ventaId) await recalcularVenta(c.ventaId);
    await notificar({
      tipo: "YAPE",
      titulo: `✅ Pago verificado: ${sol(e.monto)}`,
      mensaje: [
        c.ventaId ? `Venta #${c.ventaId}` : null,
        e.pagador ?? c.venta?.clienteNombre ?? null,
        e.etiqueta,
      ]
        .filter(Boolean)
        .join(" · "),
      meta: { pagoId: c.id, ventaId: c.ventaId },
    });
    return { resultado: "CONCILIADO", pagoId: c.id, ventaId: c.ventaId };
  }

  const pago = await prisma.pago.create({
    data: {
      fecha: isoAFecha(hoyISO()),
      monto: e.monto,
      metodo: e.metodo,
      origen: e.origen,
      estado: "PENDIENTE",
      verificadoEn: new Date(),
      referencia: e.referencia,
      codigoSeguridad: e.codigo,
      pagador: e.pagador,
      nota: `Recibido por ${e.etiqueta} · sin venta asociada`,
    },
  });
  await notificar({
    tipo: "YAPE",
    titulo: `💰 Dinero recibido: ${sol(e.monto)}`,
    mensaje: `${e.pagador ?? "Sin nombre"} · ${e.etiqueta} · sin venta: se aplicará cuando el cajero la registre`,
    meta: { pagoId: pago.id },
  });
  return { resultado: "SIN_VENTA", pagoId: pago.id, ventaId: null };
}

/**
 * Pago digital declarado por el cajero. Si el banco ya avisó de ese monto
 * (dinero recibido sin venta), se aplica al instante; si no, queda
 * POR_VERIFICAR hasta que llegue el aviso.
 */
export async function declararPagoDigital(d: {
  ventaId: number;
  monto: number;
  metodo: MetodoDigital;
  referencia: string | null;
  codigo?: string | null; // código de seguridad que el cajero leyó en el Yape del cliente
  nota: string | null;
  fecha: Date;
  usuarioId?: number | null; // quién declaró (trazabilidad)
}): Promise<{ verificado: boolean; pagoId: number }> {
  const desde = new Date(Date.now() - VENTANA_MS);
  const libres = await prisma.pago.findMany({
    where: {
      estado: "PENDIENTE",
      ventaId: null,
      destino: null,
      origen: { in: ["CELULAR", "IMAP"] },
      verificadoEn: { not: null }, // solo evidencia confiable
      monto: d.monto,
      createdAt: { gte: desde },
    },
    orderBy: { createdAt: "asc" },
    take: 5,
  });
  const compatibles = libres
    .filter((l) => puntajeCodigo(d.codigo, l.codigoSeguridad) > 0)
    .sort((a, b) => puntajeCodigo(d.codigo, b.codigoSeguridad) - puntajeCodigo(d.codigo, a.codigoSeguridad));

  for (const libre of compatibles) {
    const { count } = await prisma.pago.updateMany({
      where: { id: libre.id, estado: "PENDIENTE", ventaId: null, destino: null },
      data: {
        ventaId: d.ventaId,
        estado: "CONFIRMADO",
        usuarioId: d.usuarioId ?? null,
        aplicadoEn: new Date(),
        referencia: libre.referencia ?? d.referencia,
        codigoSeguridad: libre.codigoSeguridad ?? d.codigo ?? null,
        nota: unirNota(libre.nota, `Declarado por el cajero como ${d.metodo}`),
      },
    });
    if (count === 1) {
      await notificar({
        tipo: "YAPE",
        titulo: `✅ Pago verificado: ${sol(d.monto)}`,
        mensaje: `Venta #${d.ventaId} · ${libre.pagador ?? "Sin nombre"} · el aviso del banco ya había llegado`,
        meta: { pagoId: libre.id, ventaId: d.ventaId },
      });
      return { verificado: true, pagoId: libre.id };
    }
  }

  const pago = await prisma.pago.create({
    data: {
      fecha: d.fecha,
      ventaId: d.ventaId,
      monto: d.monto,
      metodo: d.metodo,
      origen: "MANUAL",
      estado: "POR_VERIFICAR",
      referencia: d.referencia,
      codigoSeguridad: d.codigo ?? null,
      usuarioId: d.usuarioId ?? null,
      nota: unirNota(d.nota, "Esperando aviso del banco"),
    },
  });
  return { verificado: false, pagoId: pago.id };
}

async function cfg(clave: string): Promise<string> {
  const row = await prisma.config.findUnique({ where: { clave } });
  return row?.valor ?? "";
}

async function setCfg(clave: string, valor: string): Promise<void> {
  await prisma.config.upsert({ where: { clave }, update: { valor }, create: { clave, valor } });
}

/** Minutos sin contacto del celular para avisar que está desconectado. */
const CELULAR_SILENCIO_MIN = 35;

/**
 * Revisión periódica (cada minuto, desde instrumentation):
 *  - alerta los pagos declarados que no se verificaron a tiempo;
 *  - alerta si el celular verificador dejó de reportarse.
 */
export async function revisarVerificaciones(): Promise<void> {
  const minutos = Math.max(Number(await cfg("verificacion_minutos")) || 15, 1);
  const limite = new Date(Date.now() - minutos * 60_000);

  const vencidos = await prisma.pago.findMany({
    where: { estado: "POR_VERIFICAR", alertadoEn: null, createdAt: { lt: limite } },
    include: { venta: { select: { id: true, clienteNombre: true } } },
    take: 20,
  });
  for (const p of vencidos) {
    const { count } = await prisma.pago.updateMany({
      where: { id: p.id, alertadoEn: null },
      data: { alertadoEn: new Date() },
    });
    if (count !== 1) continue;
    const hace = Math.round((Date.now() - p.createdAt.getTime()) / 60_000);
    await notificar({
      tipo: "ALERTA",
      titulo: `⚠️ Pago sin verificar: ${sol(num(p.monto))}`,
      mensaje: `Venta #${p.ventaId ?? "—"} · ${p.venta?.clienteNombre ?? "Mostrador"} · ${p.metodo} declarado hace ${hace} min y el banco no avisó`,
      meta: { pagoId: p.id, ventaId: p.ventaId },
    });
  }

  if (!(await cfg("notificador_token_hash"))) return; // celular aún no configurado
  const ultimo = Date.parse(await cfg("notificador_ultimo_contacto"));
  if (!Number.isFinite(ultimo)) return;
  if (Date.now() - ultimo > CELULAR_SILENCIO_MIN * 60_000 && (await cfg("notificador_alerta_enviada")) !== "1") {
    await setCfg("notificador_alerta_enviada", "1");
    await notificar({
      tipo: "ALERTA",
      titulo: "📵 Celular verificador sin conexión",
      mensaje: `No se reporta desde hace más de ${CELULAR_SILENCIO_MIN} min. Los pagos Yape/Plin no se pueden verificar hasta que vuelva.`,
    });
  }
}

/** El celular se reportó: guarda la hora y avisa si volvió tras una alerta. */
export async function registrarContactoCelular(): Promise<void> {
  await setCfg("notificador_ultimo_contacto", new Date().toISOString());
  if ((await cfg("notificador_alerta_enviada")) === "1") {
    await setCfg("notificador_alerta_enviada", "0");
    await notificar({ tipo: "INFO", titulo: "📱 Celular verificador reconectado" });
  }
}

/**
 * Resumen diario del cuadre de pagos digitales (Yape, Plin, transferencia):
 * lo verificado, lo declarado que el banco nunca avisó y el dinero que llegó
 * sin venta. Se envía una vez al día a la hora `resumen_hora`: sin configurar
 * = 21:00; guardado vacío = nunca.
 */
export async function enviarResumenDiario(): Promise<void> {
  const fila = await prisma.config.findUnique({ where: { clave: "resumen_hora" } });
  const hora = fila ? (fila.valor ?? "") : "21:00";
  if (!/^\d{2}:\d{2}$/.test(hora) || horaActualHHMM() < hora) return;

  // Reclamo atómico del día: con varias instancias solo una envía el resumen.
  const hoy = hoyISO();
  await prisma.config.upsert({
    where: { clave: "resumen_ultimo_dia" },
    update: {},
    create: { clave: "resumen_ultimo_dia", valor: "" },
  });
  const { count } = await prisma.config.updateMany({
    where: { clave: "resumen_ultimo_dia", NOT: { valor: hoy } },
    data: { valor: hoy },
  });
  if (count !== 1) return;

  const pagos = await prisma.pago.findMany({
    where: { fecha: isoAFecha(hoy), metodo: { in: [...METODOS_DIGITALES] } },
    include: { venta: { select: { id: true, clienteNombre: true } } },
    orderBy: { createdAt: "asc" },
  });
  if (!pagos.length) return;

  const suma = (xs: typeof pagos) => r2(xs.reduce((s, p) => s + num(p.monto), 0));
  const hhmm = (d: Date) =>
    new Intl.DateTimeFormat("es-PE", {
      timeZone: process.env.ZONA_HORARIA?.trim() || "America/Lima",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(d);
  const detalle = (xs: typeof pagos) =>
    xs
      .slice(0, 8)
      .map(
        (p) =>
          `  · ${sol(num(p.monto))} ${hhmm(p.createdAt)}` +
          (p.ventaId ? ` · venta #${p.ventaId}` : "") +
          (p.venta?.clienteNombre ?? p.pagador ? ` · ${p.venta?.clienteNombre ?? p.pagador}` : ""),
      )
      .join("\n") + (xs.length > 8 ? `\n  · … y ${xs.length - 8} más` : "");

  const verificados = pagos.filter((p) => p.estado === "CONFIRMADO" && p.verificadoEn);
  const sinAviso = pagos.filter((p) => p.estado === "CONFIRMADO" && !p.verificadoEn);
  const porVerificar = pagos.filter((p) => p.estado === "POR_VERIFICAR");
  const sinVenta = pagos.filter((p) => p.estado === "PENDIENTE" && !p.ventaId);

  const lineas = [`✅ Cuadran: ${verificados.length} · ${sol(suma(verificados))}`];
  if (porVerificar.length) {
    lineas.push(`⚠️ Declarados sin aviso del banco: ${porVerificar.length} · ${sol(suma(porVerificar))}`, detalle(porVerificar));
  }
  if (sinVenta.length) {
    lineas.push(`💰 Llegaron sin venta registrada: ${sinVenta.length} · ${sol(suma(sinVenta))}`, detalle(sinVenta));
  }
  if (sinAviso.length) {
    lineas.push(`✋ Confirmados a mano (sin aviso del banco): ${sinAviso.length} · ${sol(suma(sinAviso))}`);
  }
  const todoCuadra = !porVerificar.length && !sinVenta.length;

  await notificar({
    tipo: todoCuadra ? "INFO" : "ALERTA",
    titulo: todoCuadra ? `📊 Cuadre de pagos ${hoy}: todo cuadra` : `📊 Cuadre de pagos ${hoy}: hay diferencias`,
    mensaje: lineas.join("\n"),
    meta: { fecha: hoy },
  });
}
