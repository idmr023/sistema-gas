/**
 * Restablece credenciales (contraseña + 2FA) de los usuarios de los roles indicados.
 *
 *   node scripts/reset-credenciales.mjs                  → roles ADMIN y DESARROLLADOR
 *   node scripts/reset-credenciales.mjs ADMIN DESARROLLADOR
 *   node scripts/reset-credenciales.mjs --dry-run
 *
 * Qué hace por usuario:
 *   - password_hash       ← hash de la contraseña por defecto (scrypt+salt, lib/password.ts)
 *   - must_change_password← true (obligará a cambiarla al primer ingreso)
 *   - two_factor_secret   ← NULL
 *   - two_factor_enabled  ← false (lo reconfigura por QR al entrar)
 *
 * No toca: nombre, email, rol, activo ni teléfono.
 */
import fs from "node:fs";
import crypto from "node:crypto";

function leerEnv(archivo) {
  const out = {};
  if (!fs.existsSync(archivo)) return out;
  for (const linea of fs.readFileSync(archivo, "utf8").split(/\r?\n/)) {
    const m = linea.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
  return out;
}
const ENV = { ...leerEnv(".env"), ...leerEnv(".env.local") };

/** Mismo formato que lib/password.ts: "salt:hash" (hex), scrypt N=16384. */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password.normalize("NFC"), salt, 32).toString("hex");
  return `${salt}:${hash}`;
}
function verifyPassword(password, stored) {
  const [salt, hash] = String(stored || "").split(":");
  if (!salt || !hash) return false;
  const esperado = Buffer.from(hash, "hex");
  const test = Buffer.from(crypto.scryptSync(password.normalize("NFC"), salt, 32).toString("hex"), "hex");
  return esperado.length === test.length && crypto.timingSafeEqual(esperado, test);
}

/** Contraseñas por defecto de prisma/seed.ts (CREDENCIALES). */
const CLAVES_DEFAULT = {
  admin: "Admin123!",
  colaborador: "Colabora123!",
  desarrollador: "Desarrollo123!",
};
/** Para usuarios no-seed: clave temporal genérica (deben cambiarla al entrar). */
const CLAVE_TEMPORAL = "CambiarClave123!";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const roles = args.filter((a) => !a.startsWith("--")).map((a) => a.toUpperCase());
const ROLES = roles.length ? roles : ["ADMIN", "DESARROLLADOR"];

const { default: pg } = await import("pg");
const db = new pg.Client({
  connectionString: ENV.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

async function main() {
  await db.connect();

  // Los roles que existen realmente (DESARROLLADOR_WEB no está sembrado).
  const { rows: rolesExistentes } = await db.query(
    `SELECT id, nombre, requiere_2fa FROM roles WHERE nombre = ANY($1) ORDER BY nombre`,
    [ROLES],
  );
  const faltantes = ROLES.filter((r) => !rolesExistentes.some((x) => x.nombre === r));
  if (faltantes.length) {
    console.log(`⚠ roles solicitados que no existen en la BD: ${faltantes.join(", ")}`);
  }
  if (!rolesExistentes.length) {
    console.log("✗ Ningún rol solicitado existe. No se hizo nada.");
    await db.end();
    return;
  }

  const { rows: usuarios } = await db.query(
    `SELECT u.id, u.nombre, u.email, u.activo, u.must_change_password, u.two_factor_enabled,
            u.two_factor_secret, r.nombre AS rol
       FROM usuarios u JOIN roles r ON r.id = u.rol_id
      WHERE r.nombre = ANY($1)
      ORDER BY r.nombre, u.nombre`,
    [rolesExistentes.map((r) => r.nombre)],
  );

  console.log(`\nRoles: ${rolesExistentes.map((r) => r.nombre).join(", ")}`);
  console.log(`Usuarios encontrados: ${usuarios.length}\n`);

  for (const u of usuarios) {
    const clave = CLAVES_DEFAULT[u.nombre] ?? CLAVE_TEMPORAL;
    const esSeed = u.nombre in CLAVES_DEFAULT;
    const nuevoHash = hashPassword(clave);

    if (dryRun) {
      console.log(
        `[dry-run] ${u.nombre} (${u.rol}) → contraseña "${clave}"${esSeed ? "" : " (temporal)"}, ` +
          `must_change_password=true, 2FA desactivado`,
      );
      continue;
    }

    await db.query(
      `UPDATE usuarios
          SET password_hash = $1,
              must_change_password = true,
              two_factor_secret = NULL,
              two_factor_enabled = false,
              updated_at = now()
        WHERE id = $2`,
      [nuevoHash, u.id],
    );

    const { rows: [check] } = await db.query(
      `SELECT password_hash, must_change_password, two_factor_enabled, two_factor_secret
         FROM usuarios WHERE id = $1`,
      [u.id],
    );
    const okPwd = verifyPassword(clave, check.password_hash);
    const ok2fa = check.two_factor_enabled === false && check.two_factor_secret === null;
    const okMcp = check.must_change_password === true;

    console.log(`${u.nombre} (id ${u.id}, rol ${u.rol})`);
    console.log(`  contraseña "${clave}"${esSeed ? "" : "  [temporal, no seed]"} → ${okPwd ? "✓ verifica" : "✗ FALLA"}`);
    console.log(`  must_change_password = true     → ${okMcp ? "✓" : "✗"}`);
    console.log(`  2FA desactivado + sin secreto   → ${ok2fa ? "✓" : "✗"}`);
    console.log(`  activo = ${u.activo} (sin cambios) | email = ${u.email}`);
    if (!okPwd || !ok2fa || !okMcp) process.exitCode = 1;
  }

  console.log(
    dryRun
      ? "\n[dry-run] no se modificó nada."
      : "\n✓ Restablecimiento completado. Al entrar, cada usuario deberá cambiar su contraseña y reconfigurar el 2FA por QR.",
  );
  console.log(
    "  Nota: la cookie de sesión es un token sin estado; las sesiones abiertas en otros dispositivos siguen vigentes hasta que el usuario cierre sesión.",
  );
  await db.end();
}

main().catch(async (e) => {
  console.error(e);
  await db.end().catch(() => {});
  process.exit(1);
});
