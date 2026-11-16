import "./env";
import crypto from "node:crypto";
import { Secret, TOTP } from "otpauth";

/**
 * TOTP (2FA) para Google Authenticator.
 * El secreto se guarda cifrado en BD (AES-256-GCM con clave derivada de AUTH_SECRET).
 */

function claveCifrado(): Buffer {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("Falta AUTH_SECRET en .env");
  return crypto.scryptSync(secret, "sistema-gas-totp", 32);
}

export function cifrarSecreto(secreto: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", claveCifrado(), iv);
  const enc = Buffer.concat([cipher.update(secreto, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${enc.toString("base64url")}`;
}

export function descifrarSecreto(dato: string | null | undefined): string | null {
  if (!dato) return null;
  try {
    const [ivB, tagB, dataB] = dato.split(".");
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      claveCifrado(),
      Buffer.from(ivB, "base64url"),
    );
    decipher.setAuthTag(Buffer.from(tagB, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(dataB, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

export function generarSecreto(nombre: string): string {
  const totp = new TOTP({
    issuer: "Sistema de Gas",
    label: nombre,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: new Secret({ size: 20 }),
  });
  return totp.secret.base32;
}

export function urlQr(nombre: string, secreto: string): string {
  const totp = new TOTP({
    issuer: "Sistema de Gas",
    label: nombre,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: secreto,
  });
  return totp.toString();
}

/** Ventana base de tolerancia del reloj (en pasos de 30 s). 2 = ±60 s. */
export const VENTANA_TOTP = 2;

/** Segundos de cada paso TOTP (periodo estándar de 30 s). */
export const SEGUNDOS_PASO = 30;

/**
 * Ventana en la que se acepta un código (en pasos de 30 s). 6 = ±3 min.
 *
 * ±60 s se queda corto: un celular con la hora manual o mal sincronizada
 * queda fuera y el usuario no puede entrar nunca. ±3 min es el desfase que
 * tolera AWS Cognito para TOTP, y mantiene una superficie de ataque pequeña
 * (13 códigos válidos a la vez).
 */
export const VENTANA_TOTP_MAX = 6;

/**
 * Ventana usada solo para DIAGNOSTICAR (nunca para aceptar): 60 = ±30 min.
 * Permite medir el desfase real de un celular muy desajustado y decírselo
 * al usuario en vez de un "código incorrecto" sin más.
 */
export const VENTANA_TOTP_DIAGNOSTICO = 60;

/** Quita espacios y guiones que algunas apps de autenticación agregan. */
export function normalizarCodigo(codigo: string): string {
  return String(codigo ?? "").replace(/[\s-]/g, "");
}

/**
 * Verifica un código TOTP.
 * Devuelve el desfase (delta) en pasos de 30 s, o `null` si no coincide.
 * Delta negativo = el celular va atrasado; positivo = va adelantado.
 */
export function validarTotp(
  secreto: string,
  codigo: string,
  ventana = VENTANA_TOTP_MAX,
): number | null {
  const limpio = normalizarCodigo(codigo);
  if (!/^\d{6}$/.test(limpio)) return null;
  const totp = new TOTP({
    issuer: "Sistema de Gas",
    label: "verify",
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: secreto,
  });
  try {
    return totp.validate({ token: limpio, window: ventana });
  } catch {
    return null;
  }
}

/** Verifica código TOTP con tolerancia de reloj (±VENTANA_TOTP_MAX pasos). */
export function verificarTotp(secreto: string, codigo: string): boolean {
  return validarTotp(secreto, codigo) !== null;
}

/**
 * Busca en qué paso habría coincidido el código, aunque esté fuera de la
 * ventana de aceptación. Sirve para decirle al usuario cuánto tiene el
 * celular desfasado en lugar de un "código incorrecto" sin más.
 */
export function detectarDesfase(
  secreto: string,
  codigo: string,
  ventanaMax = VENTANA_TOTP_DIAGNOSTICO,
): number | null {
  return validarTotp(secreto, codigo, ventanaMax);
}

/** Convierte un desfase en pasos a un texto legible ("1 min 30 s"). */
export function describeDesfase(delta: number): string {
  const total = Math.abs(delta) * SEGUNDOS_PASO;
  const min = Math.floor(total / 60);
  const seg = total % 60;
  const partes: string[] = [];
  if (min) partes.push(`${min} min`);
  if (seg) partes.push(`${seg} s`);
  return partes.join(" ") || "0 s";
}
