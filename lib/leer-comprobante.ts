import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

/**
 * Lee la foto o captura de un comprobante de Yape / Plin / transferencia
 * con Claude (visión) y devuelve los datos para llenar el pago.
 *
 * La foto NO confirma el pago: solo ahorra tipeo al cajero. La confirmación
 * sigue saliendo del aviso del banco en el celular verificador; el código de
 * seguridad leído aquí se cruza con el de ese aviso.
 */

const MODELO = "claude-opus-5-5";

const Comprobante = z.object({
  es_comprobante: z.boolean().describe("true si la imagen es un comprobante de pago Yape, Plin o transferencia"),
  app: z.enum(["YAPE", "PLIN", "TRANSFERENCIA", "DESCONOCIDO"]),
  monto: z.number().nullable().describe("Monto en soles, ej. 25.5"),
  codigo_seguridad: z.string().nullable().describe("Código de seguridad de 3 dígitos de Yape, si aparece"),
  numero_operacion: z.string().nullable().describe("N° de operación, si aparece"),
  pagador: z.string().nullable().describe("Nombre de quien pagó (el que envía), tal como aparece"),
  destinatario: z.string().nullable().describe("Nombre de quien recibe, tal como aparece"),
  fecha_hora: z.string().nullable().describe("Fecha y hora tal como aparecen en la imagen"),
  observaciones: z.string().nullable().describe("Algo raro: imagen editada, borrosa, pago enviado y no recibido, etc."),
});

export type DatosComprobante = z.infer<typeof Comprobante>;

const TIPOS = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
type TipoImagen = (typeof TIPOS)[number];

export const MAX_BYTES_FOTO = 5 * 1024 * 1024;

export function lecturaDisponible(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

export async function leerComprobante(
  datos: Buffer,
  tipo: string,
): Promise<{ ok: true; datos: DatosComprobante } | { ok: false; error: string }> {
  if (!lecturaDisponible()) return { ok: false, error: "Falta configurar ANTHROPIC_API_KEY en el servidor." };
  if (!(TIPOS as readonly string[]).includes(tipo)) return { ok: false, error: "Formato de imagen no soportado." };
  if (datos.length > MAX_BYTES_FOTO) return { ok: false, error: "La foto pesa más de 5 MB." };

  const client = new Anthropic();
  try {
    const r = await client.beta.messages.parse({
      model: MODELO,
      max_tokens: 2000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: betaZodOutputFormat(Comprobante) },
      system:
        "Lees fotos de comprobantes de pago peruanos (Yape, Plin, transferencias) para un negocio de venta de gas. " +
        "Extrae solo lo que se ve en la imagen; si un dato no aparece o no se lee con claridad, devuélvelo como null. " +
        "No inventes ni completes dígitos.",
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: tipo as TipoImagen, data: datos.toString("base64") },
            },
            { type: "text", text: "Extrae los datos de este comprobante de pago." },
          ],
        },
      ],
    });
    if (r.stop_reason === "refusal" || !r.parsed_output) {
      return { ok: false, error: "No se pudo leer la foto. Ingresa los datos a mano." };
    }
    return { ok: true, datos: r.parsed_output };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, error: "La API key de Anthropic no es válida." };
    if (e instanceof Anthropic.RateLimitError) return { ok: false, error: "Demasiadas lecturas seguidas. Intenta en un momento." };
    if (e instanceof Anthropic.APIError) return { ok: false, error: `Error del servicio de lectura (${e.status ?? "red"}).` };
    throw e;
  }
}
