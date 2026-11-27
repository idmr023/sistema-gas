import { NextResponse } from "next/server";
import { z } from "zod";
import { procesarAviso, tokenValido } from "@/lib/avisos-celular";
import { registrarContactoCelular } from "@/lib/conciliacion";

/**
 * Entrada del celular verificador (app Android): recibe las notificaciones
 * de Yape / Plin / bancos y latidos periódicos. Autenticado con el token
 * que se genera en Configuración (Authorization: Bearer …).
 */

const esquema = z.discriminatedUnion("tipo", [
  z.object({
    tipo: z.literal("ping"),
    pendientes: z.number().int().min(0).max(100_000).optional(),
    version: z.string().max(20).optional(),
  }),
  z.object({
    tipo: z.literal("aviso"),
    id: z.string().min(8).max(200),
    paquete: z.string().min(3).max(120),
    titulo: z.string().max(1000).nullish(),
    texto: z.string().max(4000).nullish(),
    recibidoEn: z.number().int().positive(),
  }),
]);

export async function POST(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : null;
  if (!(await tokenValido(token))) {
    return NextResponse.json({ ok: false, error: "Token inválido" }, { status: 401 });
  }

  const parsed = esquema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Datos inválidos" }, { status: 400 });
  }

  await registrarContactoCelular();

  const body = parsed.data;
  if (body.tipo === "ping") return NextResponse.json({ ok: true });

  try {
    const r = await procesarAviso({
      id: body.id,
      paquete: body.paquete,
      titulo: body.titulo ?? null,
      texto: body.texto ?? null,
      recibidoEn: body.recibidoEn,
    });
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    console.error("[notificador] error procesando aviso:", e);
    return NextResponse.json({ ok: false, error: "Error interno" }, { status: 500 });
  }
}
