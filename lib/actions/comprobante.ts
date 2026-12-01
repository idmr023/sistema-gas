"use server";

import { exigirPermisoApiAlguno } from "@/lib/auth";
import { leerComprobante, type DatosComprobante } from "@/lib/leer-comprobante";

export type ResultadoLectura = { ok: true; datos: DatosComprobante } | { ok: false; error: string };

/** Lee la foto del comprobante que sube el cajero (no confirma el pago). */
export async function leerFotoComprobante(formData: FormData): Promise<ResultadoLectura> {
  await exigirPermisoApiAlguno("pagos", "ventas");

  const foto = formData.get("foto");
  if (!(foto instanceof File) || foto.size === 0) return { ok: false, error: "Falta la foto." };

  try {
    const buf = Buffer.from(await foto.arrayBuffer());
    return await leerComprobante(buf, foto.type);
  } catch (e) {
    console.warn("[comprobante] lectura fallida:", e instanceof Error ? e.message : e);
    return { ok: false, error: "No se pudo leer la foto. Ingresa los datos a mano." };
  }
}
