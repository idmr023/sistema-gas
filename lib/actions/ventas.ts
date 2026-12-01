"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { notificar } from "@/lib/notify";
import { exigirPermisoApi, exigirPermisoApiAlguno, getPermisos } from "@/lib/auth";
import { isoAFecha, hoyISO } from "@/lib/dates";
import { num, r2 } from "@/lib/money";
import { normPhone } from "@/lib/phone";
import {
  declararPagoDigital,
  esMetodoDigital,
  montoPorVerificar,
  recalcularVenta as recalcular,
} from "@/lib/conciliacion";

export type Resultado = { ok: boolean; error?: string; id?: number };

const esquemaVenta = z.object({
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida"),
  clienteNombre: z.string().trim().max(120),
  direccion: z.string().trim().max(240),
  telefono: z.string().trim().max(30),
  clienteId: z.number().int().positive().nullable(),
  premium: z.boolean(),
  marcaId: z.number().int().positive().nullable(),
  cantidad: z.number().int().min(1).max(999),
  valorUnitario: z.number().min(0).max(99999),
  total: z.number().min(0),
  aCuenta: z.number().min(0),
  prestado: z.boolean(),
  regresado: z.boolean(),
  repartidorId: z.number().int().positive().nullable(),
  notas: z.string().trim().max(500),
  metodoPago: z.enum(["EFECTIVO", "YAPE", "TRANSFERENCIA", "OTRO", "TARJETA", "PLIN"]),
});

const esquemaPago = z.object({
  ventaId: z.number().int().positive(),
  monto: z.number().positive("El monto debe ser mayor a 0"),
  metodo: z.enum(["EFECTIVO", "YAPE", "TRANSFERENCIA", "OTRO", "TARJETA", "PLIN"]),
  referencia: z.string().trim().max(80),
  nota: z.string().trim().max(300),
});

/** Código de seguridad de Yape: exactamente 3 dígitos, o nada. */
function codigoSeguridad(v: FormDataEntryValue | null): string | null {
  const s = String(v ?? "").trim();
  return /^\d{3}$/.test(s) ? s : null;
}

/** Administrador = quien puede confirmar pagos sin aviso del banco. */
async function esAdmin(rolId: number): Promise<boolean> {
  return (await getPermisos(rolId)).includes("verificar_pagos");
}

/** Dinero que llegó por el banco y aún no tiene destino (venta / otro ingreso / gasto). */
const LIBRE = { estado: "PENDIENTE", ventaId: null, destino: null } as const;

/** Un cajero solo puede eliminar ventas recientes; las antiguas, el administrador. */
const VENTANA_ELIMINAR_MS = 12 * 60 * 60 * 1000;

function entero(v: FormDataEntryValue | null): number | null {
  const n = Number(v);
  return v && Number.isInteger(n) && n > 0 ? n : null;
}

function leerVenta(fd: FormData) {
  const cantidad = Number(fd.get("cantidad") ?? 1);
  const valorUnitario = num(fd.get("valorUnitario"));
  const raw = {
    fecha: String(fd.get("fecha") ?? hoyISO()),
    clienteNombre: String(fd.get("clienteNombre") ?? ""),
    direccion: String(fd.get("direccion") ?? ""),
    telefono: String(fd.get("telefono") ?? ""),
    clienteId: entero(fd.get("clienteId")),
    premium: fd.get("premium") !== null,
    marcaId: entero(fd.get("marcaId")),
    cantidad,
    valorUnitario,
    total: r2(cantidad * valorUnitario),
    aCuenta: num(fd.get("aCuenta")),
    prestado: fd.get("prestado") !== null,
    regresado: fd.get("regresado") !== null,
    repartidorId: entero(fd.get("repartidorId")),
    notas: String(fd.get("notas") ?? ""),
    metodoPago: String(fd.get("metodoPago") ?? "EFECTIVO") as
      | "EFECTIVO"
      | "YAPE"
      | "TRANSFERENCIA"
      | "OTRO"
      | "TARJETA"
      | "PLIN",
  };
  return esquemaVenta.parse(raw);
}

/** Busca (o crea) el cliente por teléfono / nombre. */
async function resolverCliente(v: {
  clienteId: number | null;
  clienteNombre: string;
  direccion: string;
  telefono: string;
}): Promise<number | null> {
  const telefono = normPhone(v.telefono);

  if (v.clienteId) {
    const existe = await prisma.cliente.findUnique({ where: { id: v.clienteId } });
    if (existe) return existe.id;
  }

  if (telefono) {
    const porTel = await prisma.cliente.findFirst({
      where: { telefono: { contains: telefono, mode: "insensitive" } },
    });
    if (porTel) {
      await prisma.cliente.update({
        where: { id: porTel.id },
        data: {
          nombre: v.clienteNombre || porTel.nombre,
          direccion: v.direccion || porTel.direccion,
        },
      });
      return porTel.id;
    }
  }

  if (v.clienteNombre.trim()) {
    const creado = await prisma.cliente.create({
      data: {
        nombre: v.clienteNombre,
        direccion: v.direccion || null,
        telefono: v.telefono || null,
      },
    });
    return creado.id;
  }

  return null;
}

export async function crearVenta(
  _prev: Resultado,
  formData: FormData,
): Promise<Resultado> {
  const sesion = await exigirPermisoApi("ventas");

  let datos: z.infer<typeof esquemaVenta>;
  try {
    datos = leerVenta(formData);
  } catch {
    return { ok: false, error: "Revisa los datos de la venta." };
  }

  // Venta creada desde un dinero ya recibido por el banco: el pago es ese, no se teclea.
  const pagoId = entero(formData.get("pagoId"));
  const pagoBanco = pagoId
    ? await prisma.pago.findFirst({ where: { id: pagoId, ...LIBRE, verificadoEn: { not: null } } })
    : null;
  if (pagoId && !pagoBanco) {
    return { ok: false, error: "Ese pago ya fue aplicado o no existe. Recarga la página." };
  }
  if (pagoBanco && num(pagoBanco.monto) > datos.total + 0.001) {
    return {
      ok: false,
      error: `El pago recibido (S/ ${num(pagoBanco.monto).toFixed(2)}) supera el total de la venta (S/ ${datos.total.toFixed(2)}).`,
    };
  }

  if (!pagoBanco && datos.aCuenta > datos.total) {
    return { ok: false, error: "Lo pagado a cuenta no puede superar el total." };
  }

  const clienteId = await resolverCliente(datos);

  const venta = await prisma.venta.create({
    data: {
      fecha: isoAFecha(datos.fecha),
      clienteId,
      clienteNombre: datos.clienteNombre || null,
      direccion: datos.direccion || null,
      telefono: datos.telefono || null,
      premium: datos.premium,
      marcaId: datos.marcaId,
      cantidad: datos.cantidad,
      valorUnitario: datos.valorUnitario,
      total: datos.total,
      aCuenta: 0,
      saldo: datos.total,
      prestado: datos.prestado,
      regresado: datos.regresado,
      repartidorId: datos.repartidorId,
      notas: datos.notas || null,
      usuarioId: sesion.id,
    },
  });

  let porVerificar = false;
  if (pagoBanco) {
    // Reclamo atómico: si otro cajero lo aplicó en paralelo, se deshace la venta.
    const { count } = await prisma.pago.updateMany({
      where: { id: pagoBanco.id, ...LIBRE },
      data: {
        ventaId: venta.id,
        estado: "CONFIRMADO",
        usuarioId: sesion.id,
        aplicadoEn: new Date(),
        nota: [pagoBanco.nota, `Venta registrada desde el pago por ${sesion.nombre}`].filter(Boolean).join(" · "),
      },
    });
    if (count !== 1) {
      await prisma.venta.delete({ where: { id: venta.id } });
      return { ok: false, error: "Otro usuario acaba de aplicar ese pago. Recarga la página." };
    }
  } else if (datos.aCuenta > 0 && esMetodoDigital(datos.metodoPago)) {
    // Yape / Plin / transferencia: no cuenta hasta que el banco lo confirme.
    const r = await declararPagoDigital({
      ventaId: venta.id,
      monto: r2(datos.aCuenta),
      metodo: datos.metodoPago,
      referencia: null,
      codigo: codigoSeguridad(formData.get("codigo")),
      nota: "Pago inicial",
      fecha: isoAFecha(datos.fecha),
      usuarioId: sesion.id,
    });
    porVerificar = !r.verificado;
  } else if (datos.aCuenta > 0) {
    const recargo = datos.metodoPago === "TARJETA" ? 2 : 0;
    const montoFinal = r2(datos.aCuenta + recargo);
    const partesNota = ["Pago inicial"];
    if (recargo) partesNota.push(`Recargo POS S/ ${recargo.toFixed(2)}`);

    await prisma.pago.create({
      data: {
        fecha: isoAFecha(datos.fecha),
        ventaId: venta.id,
        monto: montoFinal,
        metodo: datos.metodoPago,
        origen: "MANUAL",
        nota: partesNota.join(" · "),
        usuarioId: sesion.id,
        aplicadoEn: new Date(),
      },
    });
  }

  const final = await recalcular(venta.id);

  await notificar({
    tipo: "VENTA",
    titulo: `Nueva venta: ${datos.cantidad} balón(es)`,
    mensaje: [
      final?.clienteNombre || datos.clienteNombre || "Mostrador",
      final?.marca?.nombre ?? "sin marca",
      `Total S/ ${r2(datos.total).toFixed(2)}`,
      final && num(final.saldo) > 0 ? `Saldo S/ ${num(final.saldo).toFixed(2)}` : "Pagado",
      porVerificar ? `${datos.metodoPago} S/ ${r2(datos.aCuenta).toFixed(2)} por verificar` : null,
      pagoBanco ? `${pagoBanco.metodo} S/ ${num(pagoBanco.monto).toFixed(2)} ya recibido` : null,
      `por ${sesion.nombre}`,
    ]
      .filter(Boolean)
      .join(" · "),
    meta: { ventaId: venta.id, total: datos.total, saldo: final?.saldo },
  });

  revalidatePath("/ventas");
  revalidatePath("/dashboard");
  return { ok: true, id: venta.id };
}

export async function registrarPago(
  _prev: Resultado,
  formData: FormData,
): Promise<Resultado> {
  const sesion = await exigirPermisoApiAlguno("pagos", "ventas");

  const raw = {
    ventaId: Number(formData.get("ventaId")),
    monto: num(formData.get("monto")),
    metodo: String(formData.get("metodo") ?? "EFECTIVO"),
    referencia: String(formData.get("referencia") ?? ""),
    nota: String(formData.get("nota") ?? ""),
  };

  const parsed = esquemaPago.safeParse({
    ...raw,
    metodo: raw.metodo as
      | "EFECTIVO"
      | "YAPE"
      | "TRANSFERENCIA"
      | "OTRO"
      | "TARJETA"
      | "PLIN",
  });
  if (!parsed.success) return { ok: false, error: "Monto o método inválido." };

  const recargo = parsed.data.metodo === "TARJETA" ? 2 : 0;
  const montoFinal = r2(parsed.data.monto + recargo);

  const venta = await prisma.venta.findUnique({
    where: { id: parsed.data.ventaId },
    include: { marca: true },
  });
  if (!venta) return { ok: false, error: "Venta no encontrada." };

  // Lo ya declarado por Yape/Plin (esperando al banco) no se puede volver a cobrar.
  const declarado = await montoPorVerificar(venta.id);
  const saldo = r2(num(venta.saldo) - declarado);
  if (montoFinal > saldo + 0.001) {
    return {
      ok: false,
      error: declarado
        ? `El pago supera el saldo (S/ ${saldo.toFixed(2)}; hay S/ ${declarado.toFixed(2)} por verificar).`
        : `El pago supera el saldo (S/ ${saldo.toFixed(2)}).`,
    };
  }

  const partesNota = [];
  if (parsed.data.nota) partesNota.push(parsed.data.nota);
  if (recargo) partesNota.push(`Recargo POS S/ ${recargo.toFixed(2)}`);
  const notaFinal = partesNota.join(" · ") || null;

  if (esMetodoDigital(parsed.data.metodo)) {
    const r = await declararPagoDigital({
      ventaId: venta.id,
      monto: montoFinal,
      metodo: parsed.data.metodo,
      referencia: parsed.data.referencia || null,
      codigo: codigoSeguridad(formData.get("codigo")),
      nota: notaFinal,
      fecha: isoAFecha(hoyISO()),
      usuarioId: sesion.id,
    });
    if (r.verificado) await recalcular(venta.id);
    else {
      await notificar({
        tipo: "YAPE",
        titulo: `⏳ ${parsed.data.metodo} por verificar: S/ ${montoFinal.toFixed(2)}`,
        mensaje: `${venta.clienteNombre ?? "Cliente"} · venta #${venta.id} · esperando aviso del banco`,
        meta: { ventaId: venta.id, pagoId: r.pagoId },
      });
    }
    revalidatePath("/ventas");
    revalidatePath("/pagos");
    revalidatePath("/dashboard");
    return { ok: true, id: venta.id };
  }

  await prisma.pago.create({
    data: {
      fecha: isoAFecha(hoyISO()),
      ventaId: venta.id,
      monto: montoFinal,
      metodo: parsed.data.metodo,
      referencia: parsed.data.referencia || null,
      nota: notaFinal,
      origen: "MANUAL",
      estado: "CONFIRMADO",
      usuarioId: sesion.id,
      aplicadoEn: new Date(),
    },
  });

  const final = await recalcular(venta.id);

  // Yape/Plin/transferencia ya salieron arriba (quedan por verificar).
  await notificar({
    tipo: "VENTA",
    titulo: `Pago registrado: S/ ${parsed.data.monto.toFixed(2)}`,
    mensaje: `${venta.clienteNombre ?? "Cliente"} · venta #${venta.id} · ${parsed.data.metodo} · por ${sesion.nombre}`,
    meta: { ventaId: venta.id },
  });

  if (final?.estado === "PAGADO") {
    await notificar({
      tipo: "VENTA",
      titulo: `Venta #${venta.id} saldada`,
      mensaje: `Se completó el pago de S/ ${num(venta.total).toFixed(2)}`,
      meta: { ventaId: venta.id },
    });
  }

  revalidatePath("/ventas");
  revalidatePath("/dashboard");
  return { ok: true, id: venta.id };
}

/**
 * Elimina una venta sin hacer desaparecer dinero:
 *  - lo recibido por el banco vuelve a "Pagos recibidos por registrar";
 *  - lo cobrado a mano (efectivo, tarjeta…) solo lo puede borrar el administrador;
 *  - un cajero solo elimina ventas recientes. Siempre se avisa al dueño.
 */
export async function eliminarVenta(id: number): Promise<Resultado> {
  const sesion = await exigirPermisoApi("ventas");
  const admin = await esAdmin(sesion.rolId);

  const venta = await prisma.venta.findUnique({ where: { id }, include: { pagos: true } });
  if (!venta) return { ok: false, error: "Venta no encontrada." };

  const delBanco = venta.pagos.filter((p) => p.verificadoEn);
  const aMano = venta.pagos.filter((p) => !p.verificadoEn && p.estado === "CONFIRMADO");
  const declarados = venta.pagos.filter((p) => !p.verificadoEn && p.estado !== "CONFIRMADO");

  if (!admin && aMano.length) {
    return {
      ok: false,
      error: "La venta tiene pagos cobrados a mano (efectivo, tarjeta…): solo el administrador puede eliminarla.",
    };
  }
  if (!admin && Date.now() - venta.createdAt.getTime() > VENTANA_ELIMINAR_MS) {
    return { ok: false, error: "Solo el administrador puede eliminar ventas de más de 12 horas." };
  }

  await prisma.$transaction([
    prisma.pago.updateMany({
      where: { id: { in: delBanco.map((p) => p.id) } },
      data: { ventaId: null, estado: "PENDIENTE", aplicadoEn: null },
    }),
    prisma.pago.deleteMany({ where: { id: { in: [...aMano, ...declarados].map((p) => p.id) } } }),
    prisma.venta.delete({ where: { id } }),
  ]);
  for (const p of delBanco) {
    await prisma.pago.update({
      where: { id: p.id },
      data: { nota: unir(p.nota, `Liberado al eliminar la venta #${id} (${sesion.nombre})`) },
    });
  }

  const suma = (ps: typeof venta.pagos) => ps.reduce((s, p) => s + num(p.monto), 0);
  await notificar({
    tipo: "ALERTA",
    titulo: `🗑 Venta #${id} eliminada por ${sesion.nombre}`,
    mensaje: [
      venta.clienteNombre ?? "Mostrador",
      `${venta.cantidad} balón(es) · total S/ ${num(venta.total).toFixed(2)}`,
      aMano.length ? `cobro a mano borrado: S/ ${suma(aMano).toFixed(2)}` : null,
      delBanco.length ? `S/ ${suma(delBanco).toFixed(2)} del banco vuelve a "por registrar"` : null,
    ]
      .filter(Boolean)
      .join(" · "),
    meta: { ventaId: id, usuarioId: sesion.id },
  });

  revalidatePath("/ventas");
  revalidatePath("/pagos");
  revalidatePath("/dashboard");
  return { ok: true };
}

function unir(...partes: (string | null | undefined)[]): string {
  return partes.filter(Boolean).join(" · ");
}

export async function alternarRegresado(id: number): Promise<Resultado> {
  await exigirPermisoApi("ventas");
  const venta = await prisma.venta.findUnique({ where: { id } });
  if (!venta) return { ok: false, error: "Venta no encontrada." };
  await prisma.venta.update({
    where: { id },
    data: { regresado: !venta.regresado },
  });
  revalidatePath("/ventas");
  revalidatePath("/inventario");
  return { ok: true };
}

export async function eliminarPago(id: number): Promise<Resultado> {
  const sesion = await exigirPermisoApiAlguno("pagos", "ventas");
  const pago = await prisma.pago.findUnique({ where: { id } });
  if (!pago) return { ok: false, error: "Pago no encontrado." };
  // Dinero respaldado por el banco nunca se borra: se asigna o se clasifica.
  if (pago.verificadoEn) {
    return {
      ok: false,
      error: "Este dinero lo confirmó el banco y no se elimina: asígnalo a una venta o clasifícalo como otro ingreso.",
    };
  }
  // Un cobro a mano ya cuenta como dinero en caja: solo el administrador lo borra.
  if (pago.estado === "CONFIRMADO" && !(await esAdmin(sesion.rolId))) {
    return { ok: false, error: "Ese pago ya está cobrado: solo el administrador puede eliminarlo." };
  }
  await prisma.pago.delete({ where: { id } });
  if (pago.ventaId) await recalcular(pago.ventaId);

  if (pago.estado === "CONFIRMADO") {
    await notificar({
      tipo: "ALERTA",
      titulo: `🗑 Pago eliminado: S/ ${num(pago.monto).toFixed(2)} (${pago.metodo})`,
      mensaje: `Venta #${pago.ventaId ?? "—"} · por ${sesion.nombre}`,
      meta: { pagoId: id, ventaId: pago.ventaId, usuarioId: sesion.id },
    });
  }

  revalidatePath("/ventas");
  revalidatePath("/pagos");
  revalidatePath("/dashboard");
  return { ok: true };
}

/** Asigna un pago sin conciliar (Yape por correo) a una venta concreta. */
export async function asignarPago(
  _prev: Resultado,
  formData: FormData,
): Promise<Resultado> {
  const sesion = await exigirPermisoApiAlguno("pagos", "ventas");

  const pagoId = Number(formData.get("pagoId"));
  const ventaId = Number(formData.get("ventaId"));
  if (!Number.isInteger(pagoId) || !Number.isInteger(ventaId) || ventaId <= 0) {
    return { ok: false, error: "Datos inválidos." };
  }

  const [pago, venta] = await Promise.all([
    prisma.pago.findUnique({ where: { id: pagoId } }),
    prisma.venta.findUnique({ where: { id: ventaId } }),
  ]);
  if (!pago) return { ok: false, error: "Pago no encontrado." };
  if (!venta) return { ok: false, error: "Venta no encontrada." };
  if (pago.estado === "CONFIRMADO" || pago.destino) return { ok: false, error: "Ese pago ya está aplicado." };
  if (pago.ventaId) return { ok: false, error: "Ese pago ya está asignado a una venta." };
  if (!pago.verificadoEn && !(await esAdmin(sesion.rolId))) {
    return { ok: false, error: "Ese aviso no está respaldado por el banco: solo el administrador puede aplicarlo." };
  }
  // No se puede "inflar" una venta con dinero de otra operación.
  if (num(pago.monto) > num(venta.saldo) + 0.001) {
    return {
      ok: false,
      error: `El pago (S/ ${num(pago.monto).toFixed(2)}) supera el saldo de la venta #${ventaId} (S/ ${num(venta.saldo).toFixed(2)}).`,
    };
  }

  // Si el cajero ya había declarado ese monto en la venta, este aviso lo respalda:
  // se quita la declaración para no contar el pago dos veces.
  const declarado = await prisma.pago.findFirst({
    where: { ventaId, estado: "POR_VERIFICAR", monto: pago.monto },
    orderBy: { createdAt: "asc" },
  });
  const { count } = await prisma.pago.updateMany({
    where: { id: pagoId, estado: "PENDIENTE", ventaId: null, destino: null },
    data: {
      ventaId,
      estado: "CONFIRMADO",
      usuarioId: sesion.id,
      aplicadoEn: new Date(),
      nota: unir(pago.nota, `Asignado por ${sesion.nombre}`, declarado ? "reemplaza la declaración del cajero" : null),
    },
  });
  if (count !== 1) return { ok: false, error: "Ese pago cambió mientras tanto; recarga la página." };
  if (declarado) await prisma.pago.delete({ where: { id: declarado.id } });

  const final = await recalcular(ventaId);

  await notificar({
    tipo: pago.metodo === "YAPE" ? "YAPE" : "VENTA",
    titulo: `Pago de S/ ${num(pago.monto).toFixed(2)} asignado`,
    mensaje: `Venta #${ventaId}${venta.clienteNombre ? ` · ${venta.clienteNombre}` : ""}${
      final && num(final.saldo) > 0 ? ` · saldo S/ ${num(final.saldo).toFixed(2)}` : " · saldada"
    } · por ${sesion.nombre}`,
    meta: { pagoId, ventaId },
  });

  revalidatePath("/pagos");
  revalidatePath("/ventas");
  revalidatePath("/dashboard");
  return { ok: true, id: pagoId };
}

/**
 * Confirma a mano un pago declarado que el banco no avisó (por ejemplo, el
 * celular verificador estuvo apagado). Solo con permiso "verificar_pagos".
 */
export async function confirmarPagoManual(pagoId: number): Promise<Resultado> {
  const sesion = await exigirPermisoApi("verificar_pagos");
  const pago = await prisma.pago.findUnique({ where: { id: pagoId } });
  if (!pago) return { ok: false, error: "Pago no encontrado." };
  if (pago.estado !== "POR_VERIFICAR") return { ok: false, error: "Ese pago no está por verificar." };

  const { count } = await prisma.pago.updateMany({
    where: { id: pagoId, estado: "POR_VERIFICAR" },
    data: {
      estado: "CONFIRMADO",
      nota: [pago.nota, `Confirmado manualmente por ${sesion.nombre}`].filter(Boolean).join(" · "),
    },
  });
  if (count !== 1) return { ok: false, error: "El pago cambió mientras tanto; recarga la página." };
  if (pago.ventaId) await recalcular(pago.ventaId);

  await notificar({
    tipo: "INFO",
    titulo: `Pago confirmado sin aviso del banco: S/ ${num(pago.monto).toFixed(2)}`,
    mensaje: `Venta #${pago.ventaId ?? "—"} · ${pago.metodo} · por ${sesion.nombre}`,
    meta: { pagoId, ventaId: pago.ventaId },
  });

  revalidatePath("/pagos");
  revalidatePath("/ventas");
  revalidatePath("/dashboard");
  return { ok: true, id: pagoId };
}

const esquemaClasificar = z.object({
  pagoId: z.number().int().positive(),
  destino: z.enum(["INGRESO_OTRO", "DEVOLUCION_GASTO"]),
  gastoId: z.number().int().positive().nullable(),
  motivo: z.string().trim().min(5, "Explica el motivo (mínimo 5 letras).").max(300),
});

/**
 * Dinero recibido que no es una venta: no se borra, se clasifica como
 * "otro ingreso" o como devolución de un gasto existente, con motivo.
 * Queda a nombre de quien lo clasificó y se avisa al dueño.
 */
export async function clasificarPago(_prev: Resultado, formData: FormData): Promise<Resultado> {
  const sesion = await exigirPermisoApiAlguno("pagos", "ventas");

  const parsed = esquemaClasificar.safeParse({
    pagoId: Number(formData.get("pagoId")),
    destino: String(formData.get("destino") ?? ""),
    gastoId: entero(formData.get("gastoId")),
    motivo: String(formData.get("motivo") ?? ""),
  });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const { pagoId, destino, gastoId, motivo } = parsed.data;

  const pago = await prisma.pago.findFirst({ where: { id: pagoId, ...LIBRE } });
  if (!pago) return { ok: false, error: "Ese pago ya fue aplicado o no existe. Recarga la página." };
  if (!pago.verificadoEn && !(await esAdmin(sesion.rolId))) {
    return { ok: false, error: "Ese aviso no está respaldado por el banco: solo el administrador puede clasificarlo." };
  }

  let gasto = null;
  if (destino === "DEVOLUCION_GASTO") {
    if (!gastoId) return { ok: false, error: "Elige el gasto que se está devolviendo." };
    gasto = await prisma.gasto.findUnique({ where: { id: gastoId } });
    if (!gasto) return { ok: false, error: "Gasto no encontrado." };
  }

  const { count } = await prisma.pago.updateMany({
    where: { id: pagoId, ...LIBRE },
    data: {
      estado: "CONFIRMADO",
      destino,
      gastoId: gasto?.id ?? null,
      motivo,
      usuarioId: sesion.id,
      aplicadoEn: new Date(),
    },
  });
  if (count !== 1) return { ok: false, error: "Ese pago cambió mientras tanto; recarga la página." };

  const etiqueta =
    destino === "INGRESO_OTRO"
      ? "otro ingreso"
      : `devolución del gasto #${gasto!.id} (${gasto!.tipo}, S/ ${num(gasto!.monto).toFixed(2)})`;
  await notificar({
    tipo: "ALERTA",
    titulo: `💸 S/ ${num(pago.monto).toFixed(2)} clasificado como ${etiqueta}`,
    mensaje: `${pago.pagador ?? "Sin nombre"} · ${pago.metodo} · "${motivo}" · por ${sesion.nombre}`,
    meta: { pagoId, gastoId: gasto?.id ?? null, usuarioId: sesion.id },
  });

  revalidatePath("/ventas");
  revalidatePath("/pagos");
  revalidatePath("/dashboard");
  return { ok: true, id: pagoId };
}

/**
 * Corrige un error: devuelve un dinero del banco ya aplicado (a una venta o
 * clasificado) a "por registrar". Solo el administrador; se avisa al dueño.
 */
export async function liberarPago(pagoId: number): Promise<Resultado> {
  const sesion = await exigirPermisoApi("verificar_pagos");
  const pago = await prisma.pago.findUnique({ where: { id: pagoId } });
  if (!pago) return { ok: false, error: "Pago no encontrado." };
  if (!pago.verificadoEn) return { ok: false, error: "Solo se liberan pagos recibidos por el banco." };
  if (pago.estado === "PENDIENTE" && !pago.ventaId && !pago.destino) {
    return { ok: false, error: "Ese pago ya está por registrar." };
  }

  await prisma.pago.update({
    where: { id: pagoId },
    data: {
      estado: "PENDIENTE",
      ventaId: null,
      destino: null,
      gastoId: null,
      motivo: null,
      aplicadoEn: null,
      nota: unir(
        pago.nota,
        `Liberado por ${sesion.nombre}${pago.ventaId ? ` (estaba en venta #${pago.ventaId})` : pago.destino ? ` (era ${pago.destino})` : ""}`,
      ),
    },
  });
  if (pago.ventaId) await recalcular(pago.ventaId);

  await notificar({
    tipo: "ALERTA",
    titulo: `↩ Pago de S/ ${num(pago.monto).toFixed(2)} vuelve a "por registrar"`,
    mensaje: `${pago.ventaId ? `Quitado de la venta #${pago.ventaId}` : `Era ${pago.destino}`} · por ${sesion.nombre}`,
    meta: { pagoId, ventaId: pago.ventaId, usuarioId: sesion.id },
  });

  revalidatePath("/ventas");
  revalidatePath("/pagos");
  revalidatePath("/dashboard");
  return { ok: true, id: pagoId };
}
