import "server-only";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { prisma } from "./prisma";
import { notificar } from "./notify";
import { parsearCorreo } from "./parser-avisos";
import { registrarEvidencia } from "./conciliacion";
import { hoyISO, isoAFecha } from "./dates";

export type ResultadoRevision = {
  ok: boolean;
  revisados: number;
  nuevos: number;
  error?: string;
};

/** Lee la configuración actual desde la base de datos. */
async function configuracion(): Promise<Record<string, string>> {
  const filas = await prisma.config.findMany();
  return Object.fromEntries(filas.map((f) => [f.clave, f.valor ?? ""]));
}

/** Dominios de remitente aceptados como avisos reales de Yape / bancos. */
function dominiosConfiables(valor: string | undefined): string[] {
  return (valor ?? "")
    .split(/[\s,;]+/)
    .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
    .filter(Boolean);
}

function dominioCoincide(dominio: string, permitidos: string[]): boolean {
  return permitidos.some((p) => dominio === p || dominio.endsWith(`.${p}`));
}

/**
 * ¿El correo viene de verdad del banco? Cualquiera puede escribir un correo
 * que diga "te yapearon": se exige un remitente de la lista y que el servidor
 * que lo recibió (su cabecera Authentication-Results, la primera) diga dkim=pass
 * para ese mismo dominio.
 */
function remitenteVerificado(remitente: string, authResults: string | null, permitidos: string[]): boolean {
  const dominio = remitente.split("@")[1]?.toLowerCase() ?? "";
  if (!dominio || !dominioCoincide(dominio, permitidos) || !authResults) return false;
  for (const m of authResults.matchAll(/dkim=pass[^;]*?header\.(?:d|i)=@?([a-z0-9.-]+)/gi)) {
    const firmado = m[1].toLowerCase();
    if (dominio === firmado || dominio.endsWith(`.${firmado}`)) return true;
  }
  return false;
}

/** Revisa el buzón una vez. Devuelve cuántos correos se procesaron. */
export async function revisarCorreo(): Promise<ResultadoRevision> {
  const cfg = await configuracion();
  const permitidos = dominiosConfiables(cfg.imap_remitentes);

  if (cfg.imap_enabled !== "1") return { ok: false, revisados: 0, nuevos: 0, error: "Revisión desactivada." };
  if (!cfg.imap_host || !cfg.imap_user || !cfg.imap_pass) {
    return { ok: false, revisados: 0, nuevos: 0, error: "Faltan datos del correo (host/usuario/clave)." };
  }

  const client = new ImapFlow({
    host: cfg.imap_host,
    port: Number(cfg.imap_port) || 993,
    secure: true,
    auth: { user: cfg.imap_user, pass: cfg.imap_pass },
    logger: false,
    tls: { rejectUnauthorized: false },
    socketTimeout: 20000,
  });

  let revisados = 0;
  let nuevos = 0;

  try {
    await client.connect();
    const lock = await client.getMailboxLock(cfg.imap_folder || "INBOX");
    try {
      const pendientes: string[] = [];
      for await (const msg of client.fetch({ seen: false }, { envelope: true, uid: true })) {
        revisados++;
        const message = String(msg.envelope?.messageId ?? `uid-${msg.uid}`);
        pendientes.push(message);
      }

      for (const messageId of pendientes) {
        const yaExiste = await prisma.emailProcesado.findUnique({ where: { messageId } });
        if (yaExiste) continue;
        nuevos++;
      }

      if (nuevos === 0) return { ok: true, revisados, nuevos: 0 };

      // Descarga el contenido de los que aún no registramos.
      let vistos = 0;
      for await (const msg of client.fetch(
        { seen: false },
        { envelope: true, source: true, uid: true, flags: true },
      )) {
        const messageId = String(msg.envelope?.messageId ?? `uid-${msg.uid}`);
        if (await prisma.emailProcesado.findUnique({ where: { messageId } })) continue;

        const remitente = msg.envelope?.from?.[0]?.address ?? "";
        const asunto = msg.envelope?.subject ?? "";

        const raw = msg.source as unknown;
        const fuente: Buffer | null = Buffer.isBuffer(raw)
          ? raw
          : typeof raw === "string"
            ? Buffer.from(raw)
            : null;
        const email = fuente ? await simpleParser(fuente).catch(() => null) : null;
        const extraido = [
          email?.text ?? "",
          typeof email?.html === "string" ? email.html.replace(/<[^>]+>/g, " ") : "",
        ]
          .join(" ")
          .trim();
        const plano = `${asunto} ${extraido || (fuente ? fuente.toString("utf8") : "")}`;
        const datos = parsearCorreo(`${remitente} ${asunto}`, extraido || (fuente ? fuente.toString("utf8") : ""));
        const cuerpo = plano.replace(/\s+/g, " ").trim().slice(0, 1500);
        const authResults =
          email?.headerLines.find((h) => h.key === "authentication-results")?.line ?? null;
        let pagoId: number | null = null;

        if (datos && remitenteVerificado(remitente, authResults, permitidos)) {
          const r = await registrarEvidencia({
            app: datos.app,
            monto: datos.monto,
            metodo: datos.metodo,
            etiqueta: `Correo ${datos.etiqueta}`,
            pagador: datos.pagador,
            referencia: datos.referencia,
            codigo: datos.codigo,
            recibidoEn: email?.date ?? new Date(),
            origen: "IMAP",
          });
          pagoId = r.pagoId;
        } else if (datos) {
          // Sin remitente verificado no es evidencia: queda visible pero no confirma nada.
          const pago = await prisma.pago.create({
            data: {
              fecha: isoAFecha(hoyISO()),
              monto: datos.monto,
              metodo: datos.metodo,
              origen: "IMAP",
              estado: "PENDIENTE",
              referencia: datos.referencia,
              pagador: datos.pagador,
              nota: permitidos.length
                ? `Correo SIN VERIFICAR (remitente ${remitente || "desconocido"})`
                : "Correo sin verificar: configura los remitentes confiables",
            },
          });
          pagoId = pago.id;
          await notificar({
            tipo: "ALERTA",
            titulo: `Correo de ${datos.etiqueta} sin verificar: S/ ${datos.monto.toFixed(2)}`,
            mensaje: `Remitente ${remitente || "desconocido"} · no se aplicó a ninguna venta`,
            meta: { pagoId: pago.id },
          });
        }

        await prisma.emailProcesado.create({
          data: {
            messageId,
            remitente,
            asunto,
            fechaCorreo: isoAFecha(hoyISO()),
            monto: datos?.monto ?? null,
            referencia: datos?.referencia ?? null,
            pagador: datos?.pagador ?? null,
            crudo: cuerpo,
            pagoId,
          },
        });
        vistos++;
        if (vistos >= 10) break; // tope por revisión
      }

      return { ok: true, revisados, nuevos: Math.min(vistos, 10) };
    } finally {
      lock.release();
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, revisados, nuevos, error: `Error IMAP: ${msg}` };
  } finally {
    try {
      await client.logout();
    } catch {
      /* desconectado */
    }
  }
}
