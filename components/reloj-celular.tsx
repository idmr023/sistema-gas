"use client";

import { useEffect, useState } from "react";

/**
 * Compara el reloj del celular con el del servidor.
 *
 * Los códigos TOTP dependen de que ambos relojes coincidan. La página
 * mostraba la hora del servidor en UTC ("Mon, 16 Nov 2026 00:44:15 GMT"), lo
 * que en una zona horaria como UTC-5 se ve como "el servidor va 5 horas
 * adelantado" y confunde. Aquí se muestra la misma hora del servidor en la
 * zona local del usuario y, si hay diferencia, se dice cuántos segundos
 * lleva el celular desfasado.
 */
export default function RelojCelular({ servidorIso }: { servidorIso: string }) {
  const [dif, setDif] = useState<number | null>(null);
  const [ahora, setAhora] = useState<Date | null>(null);

  useEffect(() => {
    const calcular = () => {
      const servidor = new Date(servidorIso).getTime();
      const local = Date.now();
      // El servidor generó la página hace un instante; medimos la deriva
      // desde que el navegador recibió la respuesta (red + render).
      const deriva = Math.round((local - servidor) / 1000);
      setDif(deriva);
      setAhora(new Date(local));
    };
    calcular();
    const t = setInterval(calcular, 15_000);
    return () => clearInterval(t);
  }, [servidorIso]);

  const zona = ahora
    ? ahora.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : "--:--:--";

  const desfase =
    dif === null ? null : dif > 1 ? `adelantado ${dif} s` : dif < -1 ? `atrasado ${-dif} s` : null;

  return (
    <div className="mt-2 space-y-1 text-[11px] text-slate-400">
      <p>
        Hora del servidor:{" "}
        <span className="font-mono">
          {servidorIso ? new Date(servidorIso).toLocaleString(undefined, { dateStyle: "short", timeStyle: "medium" }) : "—"}
        </span>{" "}
        (tu zona horaria)
      </p>
      <p>
        Tu celular: <span className="font-mono">{zona}</span>
        {desfase && (
          <span className="ml-1 font-semibold text-amber-600">· {desfase}</span>
        )}
      </p>
      {desfase && (
        <p className="text-amber-600">
          Tu reloj está {desfase}. Activa la hora automática o corrige la del celular.
        </p>
      )}
    </div>
  );
}
