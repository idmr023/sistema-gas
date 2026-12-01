/** Utilidades de fecha: las fechas se guardan como `YYYY-MM-DD` (UTC a medianoche). */

/**
 * Zona horaria del negocio (Perú). Importante: el servidor puede estar en
 * UTC (Render, Neon) mientras el negocio cierra el día a las 23:59 hora
 * local. Sin fijar la zona, "hoy" cambiaría a las 19:00 (UTC-5) y los pagos
 * registrados por la tarde se fecharían en el día siguiente.
 * Se puede cambiar con la variable de entorno ZONA_HORARIA.
 */
const ZONA_POR_DEFECTO = "America/Lima";

function zonaNegocio(): string {
  const z = process.env.ZONA_HORARIA?.trim();
  return z || ZONA_POR_DEFECTO;
}

/** 'YYYY-MM-DD' de un instante, en la zona horaria del negocio. */
function isoEnZona(d: Date): string {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: zonaNegocio(),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const get = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
/** Hora actual 'HH:MM' (24 h) en la zona horaria del negocio. */
export function horaActualHHMM(): string {
  const partes = new Intl.DateTimeFormat("en-GB", {
    timeZone: zonaNegocio(),
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const get = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? "00";
  return `${get("hour")}:${get("minute")}`;
}

/** Fecha de hoy (según la zona horaria del negocio). */
export function hoyISO(): string {
  return isoEnZona(new Date());
}

/** Hoy menos N días. */
export function diasAtrasISO(n: number): string {
  return moverDias(hoyISO(), -n);
}

/** 'YYYY-MM-DD' → objeto Date (medianoche UTC) para Prisma @db.Date. */
export function isoAFecha(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

/** Date de Prisma @db.Date → 'YYYY-MM-DD'. */
export function fechaAISO(d: Date | string): string {
  if (typeof d === "string") return d.slice(0, 10);
  return d.toISOString().slice(0, 10);
}

/** 'YYYY-MM-DD' → 'DD/MM/YYYY'. */
export function fechaLarga(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MESES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

/** 'YYYY-MM-DD' → 'lunes, 25 de octubre de 2026'. */
export function fechaLegible(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dia = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${DIAS[dia]}, ${d} de ${MESES[m - 1]} de ${y}`;
}

/** Suma/resta días a un ISO. */
export function moverDias(iso: string, dias: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const f = new Date(Date.UTC(y, m - 1, d + dias));
  return f.toISOString().slice(0, 10);
}

/** Minutos transcurridos desde un instante (epoch ms) hasta ahora. */
export function minutosDesde(ms: number): number {
  return Math.round((Date.now() - ms) / 60_000);
}
