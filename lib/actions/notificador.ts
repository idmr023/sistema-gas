"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { exigirPermisoApi } from "@/lib/auth";
import { hashToken } from "@/lib/avisos-celular";

/**
 * Genera (o rota) el token del celular verificador. Solo se guarda su hash:
 * el token se muestra una única vez y el anterior deja de funcionar.
 */
export async function generarTokenCelular(): Promise<{ ok: boolean; token?: string; error?: string }> {
  await exigirPermisoApi("verificar_pagos");
  const token = `gv_${randomBytes(24).toString("base64url")}`;
  const filas: [string, string][] = [
    ["notificador_token_hash", hashToken(token)],
    ["notificador_ultimo_contacto", ""],
    ["notificador_alerta_enviada", "0"],
  ];
  for (const [clave, valor] of filas) {
    await prisma.config.upsert({ where: { clave }, update: { valor }, create: { clave, valor } });
  }
  revalidatePath("/configuracion");
  return { ok: true, token };
}
