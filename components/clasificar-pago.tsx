"use client";

import { useActionState, useState } from "react";
import { clasificarPago, type Resultado } from "@/lib/actions/ventas";

const inicial: Resultado = { ok: false };

/** Dinero recibido que no es venta: otro ingreso o devolución de un gasto, con motivo. */
export default function ClasificarPago({
  pagoId,
  monto,
  gastos,
}: {
  pagoId: number;
  monto: string;
  gastos: { id: number; texto: string }[];
}) {
  const [abierto, setAbierto] = useState(false);
  const [destino, setDestino] = useState("INGRESO_OTRO");
  const [estado, accion, pendiente] = useActionState(clasificarPago, inicial);

  if (!abierto) {
    return (
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAbierto(true)}>
        No es venta…
      </button>
    );
  }

  return (
    <form
      action={accion}
      onSubmit={(e) => {
        if (!confirm(`¿Registrar S/ ${monto} como dinero que NO es venta? Se avisará al administrador.`)) {
          e.preventDefault();
        }
      }}
      className="flex w-full flex-col gap-2 rounded-xl bg-slate-50 p-3 sm:w-80"
    >
      <input type="hidden" name="pagoId" value={pagoId} />
      <select
        name="destino"
        className="input !py-1 text-xs"
        value={destino}
        onChange={(e) => setDestino(e.target.value)}
      >
        <option value="INGRESO_OTRO">Otro ingreso (préstamo, aporte…)</option>
        <option value="DEVOLUCION_GASTO">Devolución de un gasto</option>
      </select>
      {destino === "DEVOLUCION_GASTO" && (
        <select name="gastoId" className="input !py-1 text-xs" required defaultValue="">
          <option value="" disabled>
            ¿Qué gasto se devuelve?
          </option>
          {gastos.map((g) => (
            <option key={g.id} value={g.id}>
              {g.texto}
            </option>
          ))}
        </select>
      )}
      <input
        name="motivo"
        className="input !py-1 text-xs"
        placeholder="Motivo (obligatorio)"
        minLength={5}
        maxLength={300}
        required
      />
      <div className="flex gap-2">
        <button className="btn btn-primary btn-sm" disabled={pendiente}>
          {pendiente ? "…" : "Guardar"}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAbierto(false)}>
          Cancelar
        </button>
      </div>
      {estado.error && <span className="text-xs font-semibold text-red-500">{estado.error}</span>}
    </form>
  );
}
