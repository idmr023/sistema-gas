"use client";

import { useRef, useState } from "react";
import { leerFotoComprobante } from "@/lib/actions/comprobante";

/** Reduce la foto (máx. 1600 px, JPEG) para que suba rápido y pese < 1 MB. */
async function comprimir(archivo: File): Promise<Blob> {
  const bitmap = await createImageBitmap(archivo);
  const escala = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * escala);
  canvas.height = Math.round(bitmap.height * escala);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((ok, mal) =>
    canvas.toBlob((b) => (b ? ok(b) : mal(new Error("No se pudo procesar la foto"))), "image/jpeg", 0.85),
  );
}

/**
 * Código de seguridad de Yape + botón para leer la foto del comprobante.
 * La foto solo llena los campos: el pago sigue esperando el aviso del banco.
 */
export default function DatosYape({
  sufijo,
  onMonto,
  onReferencia,
}: {
  sufijo: string;
  onMonto?: (monto: number) => void;
  onReferencia?: (ref: string) => void;
}) {
  const [codigo, setCodigo] = useState("");
  const [leyendo, setLeyendo] = useState(false);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "error" | "ojo"; texto: string } | null>(null);
  const inputFoto = useRef<HTMLInputElement>(null);

  async function alElegirFoto(archivo: File | undefined) {
    if (!archivo) return;
    setLeyendo(true);
    setAviso(null);
    try {
      const fd = new FormData();
      fd.append("foto", await comprimir(archivo), "comprobante.jpg");
      const r = await leerFotoComprobante(fd);
      if (!r.ok) {
        setAviso({ tipo: "error", texto: r.error });
        return;
      }
      const d = r.datos;
      if (!d.es_comprobante) {
        setAviso({ tipo: "error", texto: "La foto no parece un comprobante de pago." });
        return;
      }
      if (d.codigo_seguridad && /^\d{3}$/.test(d.codigo_seguridad)) setCodigo(d.codigo_seguridad);
      if (d.monto && d.monto > 0) onMonto?.(d.monto);
      if (d.numero_operacion) onReferencia?.(d.numero_operacion);
      const partes = [
        d.monto ? `S/ ${d.monto.toFixed(2)}` : null,
        d.pagador,
        d.fecha_hora,
        d.codigo_seguridad ? `cód. ${d.codigo_seguridad}` : null,
      ].filter(Boolean);
      setAviso(
        d.observaciones
          ? { tipo: "ojo", texto: `${partes.join(" · ")} — Ojo: ${d.observaciones}` }
          : { tipo: "ok", texto: `Leído: ${partes.join(" · ")}. Revisa antes de guardar.` },
      );
    } catch {
      setAviso({ tipo: "error", texto: "No se pudo leer la foto. Ingresa los datos a mano." });
    } finally {
      setLeyendo(false);
      if (inputFoto.current) inputFoto.current.value = "";
    }
  }

  const colores = { ok: "text-emerald-700", error: "text-red-600", ojo: "text-amber-700" };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-end gap-2">
        <div className="w-28">
          <label className="label" htmlFor={`codigo-${sufijo}`}>
            Cód. seguridad
          </label>
          <input
            id={`codigo-${sufijo}`}
            name="codigo"
            className="input"
            inputMode="numeric"
            pattern="\d{3}"
            maxLength={3}
            placeholder="123"
            title="Los 3 dígitos que muestra el Yape del cliente"
            value={codigo}
            onChange={(e) => setCodigo(e.target.value.replace(/\D/g, "").slice(0, 3))}
          />
        </div>
        <button
          type="button"
          className="btn btn-ghost whitespace-nowrap"
          disabled={leyendo}
          onClick={() => inputFoto.current?.click()}
        >
          {leyendo ? "Leyendo…" : "📷 Leer foto"}
        </button>
        <input
          ref={inputFoto}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => alElegirFoto(e.target.files?.[0])}
        />
      </div>
      {aviso && <p className={`text-xs font-semibold ${colores[aviso.tipo]}`}>{aviso.texto}</p>}
    </div>
  );
}
