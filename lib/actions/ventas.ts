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
  await exigirPermisoApi("ventas");

  let datos: z.infer<typeof esquemaVenta>;
  try {
    datos = leerVenta(formData);
  } catch {
    return { ok: false, error: "Revisa los datos de la venta." };
  }

  if (datos.aCuenta > datos.total) {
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
    },
  });

  let porVerificar = false;
  if (datos.aCuenta > 0 && esMetodoDigital(datos.metodoPago)) {
    // Yape / Plin / transferencia: no cuenta hasta que el banco lo confirme.
    const r = await declararPagoDigital({
      ventaId: venta.id,
      monto: r2(datos.aCuenta),
      metodo: datos.metodoPago,
      referencia: null,
      codigo: codigoSeguridad(formData.get("codigo")),
      nota: "Pago inicial",
      fecha: isoAFecha(datos.fecha),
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
  await exigirPermisoApiAlguno("pagos", "ventas");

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
    },
  });

  const final = await recalcular(venta.id);

  // Yape/Plin/transferencia ya salieron arriba (quedan por verificar).
  await notificar({
    tipo: "VENTA",
    titulo: `Pago registrado: S/ ${parsed.data.monto.toFixed(2)}`,
    mensaje: `${venta.clienteNombre ?? "Cliente"} · venta #${venta.id}`,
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

export async function eliminarVenta(id: number): Promise<Resultado> {
  await exigirPermisoApi("ventas");
  try {
    await prisma.venta.delete({ where: { id } });
  } catch {
    return { ok: false, error: "No se pudo eliminar." };
  }
  revalidatePath("/ventas");
  revalidatePath("/dashboard");
  return { ok: true };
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
  // Un pago respaldado por el banco es dinero real: no lo borra cualquiera.
  if (pago.verificadoEn && !(await getPermisos(sesion.rolId)).includes("verificar_pagos")) {
    return { ok: false, error: "Ese pago lo confirmó el banco: solo el administrador puede eliminarlo." };
  }
  await prisma.pago.delete({ where: { id } });
  if (pago.ventaId) await recalcular(pago.ventaId);
  revalidatePath("/ventas");
  revalidatePath("/pagos");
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
  if (pago.estado === "CONFIRMADO") return { ok: false, error: "Ese pago ya está aplicado." };
  if (pago.ventaId) return { ok: false, error: "Ese pago ya está asignado a una venta." };
  if (!pago.verificadoEn && !(await getPermisos(sesion.rolId)).includes("verificar_pagos")) {
    return { ok: false, error: "Ese aviso no está respaldado por el banco: solo el administrador puede aplicarlo." };
  }

  // Si el cajero ya había declarado ese monto en la venta, este aviso lo respalda:
  // se quita la declaración para no contar el pago dos veces.
  const declarado = await prisma.pago.findFirst({
    where: { ventaId, estado: "POR_VERIFICAR", monto: pago.monto },
    orderBy: { createdAt: "asc" },
  });
  if (declarado) await prisma.pago.delete({ where: { id: declarado.id } });

  await prisma.pago.update({
    where: { id: pagoId },
    data: {
      ventaId,
      estado: "CONFIRMADO",
      nota: [pago.nota, "Asignado manualmente", declarado ? "reemplaza la declaración del cajero" : null]
        .filter(Boolean)
        .join(" · "),
    },
  });

  const final = await recalcular(ventaId);

  await notificar({
    tipo: pago.metodo === "YAPE" ? "YAPE" : "VENTA",
    titulo: `Pago de S/ ${num(pago.monto).toFixed(2)} asignado`,
    mensaje: `Venta #${ventaId}${venta.clienteNombre ? ` · ${venta.clienteNombre}` : ""}${
      final && num(final.saldo) > 0 ? ` · saldo S/ ${num(final.saldo).toFixed(2)}` : " · saldada"
    }`,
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
