"use client";

import { useState } from "react";
import { confirmarPagoManual } from "@/lib/actions/ventas";

/** Confirma a mano un pago declarado que el banco no avisó. */
export default function ConfirmarPago({ pagoId, monto }: { pagoId: number; monto: string }) {
  const [cargando, setCargando] = useState(false);

  async function confirmar() {
    if (
      !confirm(
        `¿Confirmar S/ ${monto} sin aviso del banco?\n\nHazlo solo si revisaste en la app de Yape/banco que el dinero llegó.`,
      )
    )
      return;
    setCargando(true);
    const r = await confirmarPagoManual(pagoId);
    setCargando(false);
    if (!r.ok) alert(r.error ?? "No se pudo confirmar");
    else location.reload();
  }

  return (
    <button type="button" className="btn btn-ghost btn-sm" onClick={confirmar} disabled={cargando}>
      {cargando ? "…" : "🛡️ Confirmar"}
    </button>
  );
}
