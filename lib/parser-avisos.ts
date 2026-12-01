/**
 * Lectura de avisos de pago: notificaciones de Yape / apps de banco (Plin,
 * transferencias) que reenvía el celular verificador, y cuerpos de correo.
 *
 * Módulo puro (sin BD) para poder probarlo aislado. Los formatos de los bancos
 * cambian sin aviso: las expresiones son tolerantes y todo lo que no se
 * reconoce se guarda crudo en `avisos_pago` para poder ajustarlas.
 */

export type AppBanco = "YAPE" | "INTERBANK" | "BBVA" | "SCOTIABANK" | "BCP";
export type MetodoDigital = "YAPE" | "PLIN" | "TRANSFERENCIA";

/** Apps Android cuyas notificaciones se aceptan como evidencia de pago. */
export const PAQUETES: Record<string, { app: AppBanco; etiqueta: string }> = {
  "com.bcp.innovacxion.yapeapp": { app: "YAPE", etiqueta: "Yape" },
  "pe.com.interbank.mobilebanking": { app: "INTERBANK", etiqueta: "Interbank" },
  "com.bbva.nxt_peru": { app: "BBVA", etiqueta: "BBVA" },
  "pe.com.scotiabank.blpm.android.client": { app: "SCOTIABANK", etiqueta: "Scotiabank" },
};

export type AvisoLeido =
  | {
      reconocido: true;
      app: AppBanco;
      etiqueta: string; // "Yape", "Plin · Interbank", "Transferencia · BBVA"
      metodo: MetodoDigital;
      monto: number;
      pagador: string | null;
      referencia: string | null;
      codigo: string | null; // código de seguridad de Yape (3 dígitos)
    }
  | { reconocido: false; app: AppBanco | null; motivo: string };

/** 'S/ 1.234,56' | 'S/ 1234.56' | '1,234.56' → 1234.56 */
export function aMonto(t: string): number {
  let s = t.replace(/[^\d.,]/g, "");
  if (s.includes(",") && s.includes(".")) {
    s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (s.includes(",")) {
    s = /,\d{1,2}$/.test(s) ? s.replace(",", ".") : s.replace(/,/g, "");
  }
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

/** Dinero que SALE de la cuenta: nunca es un cobro. Se evalúa primero. */
const SALIDA =
  /\b(yapeaste|plineaste|enviaste|pagaste|transferiste|has\s+enviado|has\s+pagado|realizaste|compraste|retiraste|consumo|cargo\s+(?:de|por)|d[eé]bito)\b/i;

/** Dinero que ENTRA a la cuenta. */
const ENTRADA =
  /(te\s+(?:envi[oó]|yape[oó]|pline[oó]|plin|transfiri[oó]|deposit[oó]|pag[oó])|te\s+(?:yapearon|plinearon|transfirieron|enviaron|depositaron|pagaron)|recibiste|has\s+recibido|te\s+lleg[oó]|abono|recibido\s+de|transferencia\s+recibida|ingres[oó]\s+a\s+tu\s+cuenta)/i;

// Sin separador final: "S/ 25.50." no debe capturar el punto de cierre de frase.
const MONTO = /(?:S\/\.?|PEN|soles?)\s*(\d+(?:[.,]\d+)*)/i;

// La continuación no debe tragarse lo que sigue al nombre: "ANA GOMEZ. N° de operación".
// Tampoco el inicio de la frase siguiente: "CARLOS RUIZ. Te recordamos…".
const NO_NOMBRE_SIGUE = String.raw`(?!N[°º]|Nro\b|Op\b|Operaci|C[oó]d|Ref\b|Monto\b|Fecha\b|Hora\b|Te\b|Tu\b|Si\b|Gracias|Recuerda|Puedes|Para\b|El\b|La\b|Este\b|Esta\b)`;
const NOMBRE = String.raw`[A-ZÁÉÍÓÚÑ][\p{L}.'*-]+(?:\s+${NO_NOMBRE_SIGUE}[A-ZÁÉÍÓÚÑ*][\p{L}.'*-]*){0,4}`;
const PAGADOR_ANTES = new RegExp(
  String.raw`(${NOMBRE})\s+te\s+(?:envi|yape|pline|plin|transfir|deposit|pag)`,
  "u",
);
const PAGADOR_DESPUES = new RegExp(String.raw`(?:\bde|\bdesde|\bpor)\s+(${NOMBRE})`, "u");
const NO_ES_NOMBRE = /^(yape|plin|interbank|bbva|scotiabank|bcp|tu|su|un|una|s\/|pen|soles?|cuenta)\b/i;

const REFERENCIA =
  /(?:n[°º.]?\s*(?:de\s+)?operaci[oó]n|c[oó]d(?:igo)?\.?\s+de\s+operaci[oó]n|operaci[oó]n(?:\s+n[°º.]?)?)\s*[:#]?\s*(\d{4,})/i;

// "El cód. de seguridad es: 431" (Yape). Lo ve también el pagador en su pantalla.
const CODIGO_SEGURIDAD = /c[oó]d(?:igo)?\.?\s+de\s+seguridad(?:\s+es)?\s*[:#]?\s*(\d{3})(?!\d)/i;

/** Código de seguridad de Yape, si el texto lo trae. */
export function extraerCodigo(plano: string): string | null {
  return plano.match(CODIGO_SEGURIDAD)?.[1] ?? null;
}

function limpiar(t: string): string {
  return t.replace(/\s+/g, " ").trim();
}

/** Quién pagó, si el texto lo dice. */
export function extraerPagador(plano: string): string | null {
  for (const re of [PAGADOR_ANTES, PAGADOR_DESPUES]) {
    const m = plano.match(re);
    // "Plin. ROSA DIAZ te plineó…": quita el nombre de la app pegado delante.
    const nombre = m?.[1]
      ?.replace(/^(?:(?:yape|plin|interbank|bbva|scotiabank|constancia|confirmaci[oó]n|notificaci[oó]n|pago)[!.:]?\s+)+/i, "")
      .replace(/(\p{L}{3,})\.$/u, "$1") // punto de fin de frase, no de inicial ("Quispe R.")
      .trim();
    if (nombre && !NO_ES_NOMBRE.test(nombre)) return nombre;
  }
  return null;
}

/** Lee una notificación de pago de una app de banco. */
export function parsearAviso(paquete: string, titulo: string | null, texto: string | null): AvisoLeido {
  const origen = PAQUETES[paquete];
  if (!origen) return { reconocido: false, app: null, motivo: "App no reconocida" };

  const plano = limpiar(`${titulo ?? ""}. ${texto ?? ""}`);
  if (SALIDA.test(plano)) return { reconocido: false, app: origen.app, motivo: "Pago enviado (no es un cobro)" };
  if (!ENTRADA.test(plano)) return { reconocido: false, app: origen.app, motivo: "No es un pago recibido" };

  const m = plano.match(MONTO);
  const monto = m ? aMonto(m[1]) : 0;
  if (!monto) return { reconocido: false, app: origen.app, motivo: "Sin monto" };

  let metodo: MetodoDigital;
  let etiqueta: string;
  if (origen.app === "YAPE") {
    metodo = "YAPE";
    etiqueta = "Yape";
  } else if (/plin/i.test(plano)) {
    metodo = "PLIN";
    etiqueta = `Plin · ${origen.etiqueta}`;
  } else {
    metodo = "TRANSFERENCIA";
    etiqueta = `Transferencia · ${origen.etiqueta}`;
  }

  return {
    reconocido: true,
    app: origen.app,
    etiqueta,
    metodo,
    monto,
    pagador: extraerPagador(plano),
    referencia: plano.match(REFERENCIA)?.[1] ?? null,
    codigo: extraerCodigo(plano),
  };
}

/** Banco / app al que se refiere un texto (remitente, asunto o cuerpo de un correo). */
const BANCOS: [AppBanco, RegExp, string][] = [
  ["YAPE", /\byape\b/i, "Yape"],
  ["INTERBANK", /\binterbank\b/i, "Interbank"],
  ["BBVA", /\bbbva\b/i, "BBVA"],
  ["SCOTIABANK", /\bscotiabank\b/i, "Scotiabank"],
  // Sin \b inicial: el remitente del BCP es "…@notificacionesbcp.com.pe".
  ["BCP", /bcp\b|banco\s+de\s+cr[eé]dito/i, "BCP"],
];

export function detectarBanco(texto: string): { app: AppBanco; etiqueta: string } | null {
  for (const [app, re, etiqueta] of BANCOS) if (re.test(texto)) return { app, etiqueta };
  return null;
}

export type CorreoLeido = {
  app: AppBanco;
  etiqueta: string; // "Yape", "Plin · Interbank", "Transferencia · BBVA"
  metodo: MetodoDigital;
  monto: number;
  pagador: string | null;
  referencia: string | null;
  codigo: string | null;
};

/**
 * Lee un correo de aviso de pago recibido (Yape, Plin o transferencia).
 * El banco se toma del remitente/asunto (`cabecera`); el cuerpo solo si
 * ahí no se nota (un correo del BCP puede nombrar a Yape en el pie).
 * Devuelve null si no es un cobro.
 */
export function parsearCorreo(cabecera: string, cuerpo: string): CorreoLeido | null {
  const plano = limpiar(`${cabecera} ${cuerpo}`);
  const banco = detectarBanco(cabecera) ?? detectarBanco(cuerpo);
  if (!banco) return null;

  if (banco.app === "YAPE") {
    // Los correos de Yape a veces mezclan "yapeaste" en el pie: basta con que diga que entró.
    if (SALIDA.test(plano) && !ENTRADA.test(plano)) return null;
  } else if (!ENTRADA.test(plano) || SALIDA.test(plano)) {
    // Bancos: las constancias de transferencias ENVIADAS también llegan por correo.
    return null;
  }

  const m = plano.match(MONTO) || plano.match(/(?:monto|importe|pag[oó])\s*[: ]\s*([\d.,]+)/i);
  const monto = m ? aMonto(m[1]) : 0;
  if (!monto) return null;

  let metodo: MetodoDigital;
  let etiqueta: string;
  if (banco.app === "YAPE") {
    metodo = "YAPE";
    etiqueta = "Yape";
  } else if (/plin/i.test(plano)) {
    metodo = "PLIN";
    etiqueta = `Plin · ${banco.etiqueta}`;
  } else {
    metodo = "TRANSFERENCIA";
    etiqueta = `Transferencia · ${banco.etiqueta}`;
  }

  return {
    app: banco.app,
    etiqueta,
    metodo,
    monto,
    pagador: extraerPagador(plano),
    referencia: plano.match(REFERENCIA)?.[1] ?? null,
    codigo: extraerCodigo(plano),
  };
}
