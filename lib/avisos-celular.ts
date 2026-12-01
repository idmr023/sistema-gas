import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "./prisma";
import { parsearAviso } from "./parser-avisos";
import { registrarEvidencia } from "./conciliacion";

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Compara el token del celular con el hash guardado, en tiempo constante. */
export async function tokenValido(token: string | null): Promise<boolean> {
  if (!token) return false;
  const row = await prisma.config.findUnique({ where: { clave: "notificador_token_hash" } });
  const guardado = row?.valor ?? "";
  if (!/^[0-9a-f]{64}$/.test(guardado)) return false;
  return timingSafeEqual(Buffer.from(hashToken(token), "hex"), Buffer.from(guardado, "hex"));
}

export type AvisoEntrante = {
  id: string;
  paquete: string;
  titulo: string | null;
  texto: string | null;
  recibidoEn: number; // epoch ms del celular
};

export type ResultadoAviso = {
  resultado: string;
  duplicado?: boolean;
  motivo?: string;
  // Para la notificación en el celular ("✅ Pago confirmado S/ 25.00 · Venta #12").
  monto?: number;
  ventaId?: number | null;
  pagador?: string | null;
  etiqueta?: string;
};

/** Guarda y procesa una notificación reenviada por el celular verificador. */
export async function procesarAviso(a: AvisoEntrante): Promise<ResultadoAviso> {
  // El reloj del celular puede ir adelantado: nunca en el futuro.
  const recibidoEn = new Date(Math.min(a.recibidoEn, Date.now()));
  const leido = parsearAviso(a.paquete, a.titulo, a.texto);

  // Se reserva la clave primero: dos envíos del mismo aviso no generan dos pagos.
  let avisoId: number;
  try {
    const row = await prisma.avisoPago.create({
      data: {
        claveUnica: a.id,
        paquete: a.paquete,
        app: leido.app,
        titulo: a.titulo?.slice(0, 300) ?? null,
        texto: a.texto?.slice(0, 2000) ?? null,
        recibidoEn,
        monto: leido.reconocido ? leido.monto : null,
        pagador: leido.reconocido ? leido.pagador : null,
        referencia: leido.reconocido ? leido.referencia : null,
        codigoSeguridad: leido.reconocido ? leido.codigo : null,
        resultado: leido.reconocido ? "PROCESANDO" : leido.app ? "IGNORADO" : "NO_RECONOCIDO",
      },
    });
    avisoId = row.id;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const previo = await prisma.avisoPago.findUnique({ where: { claveUnica: a.id } });
      return { resultado: previo?.resultado ?? "DUPLICADO", duplicado: true };
    }
    throw e;
  }

  if (!leido.reconocido) return { resultado: leido.app ? "IGNORADO" : "NO_RECONOCIDO", motivo: leido.motivo };

  try {
    const r = await registrarEvidencia({
      app: leido.app,
      monto: leido.monto,
      metodo: leido.metodo,
      etiqueta: leido.etiqueta,
      pagador: leido.pagador,
      referencia: leido.referencia,
      codigo: leido.codigo,
      recibidoEn,
      origen: "CELULAR",
    });
    await prisma.avisoPago.update({
      where: { id: avisoId },
      data: { resultado: r.resultado, pagoId: r.pagoId },
    });
    return {
      resultado: r.resultado,
      monto: leido.monto,
      ventaId: r.ventaId,
      pagador: leido.pagador,
      etiqueta: leido.etiqueta,
    };
  } catch (e) {
    // Se libera la clave para que el celular reintente.
    await prisma.avisoPago.delete({ where: { id: avisoId } }).catch(() => {});
    throw e;
  }
}
