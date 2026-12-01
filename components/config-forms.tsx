"use client";

import { useActionState, useState } from "react";
import {
  guardarConfig,
  guardarMarca,
  guardarRepartidor,
  type ResultadoCfg,
} from "@/lib/actions/config";
import { generarTokenCelular } from "@/lib/actions/notificador";

const inicial: ResultadoCfg = { ok: false };

function useGuardado() {
  const [estado, accion, pendiente] = useActionState(guardarConfig, inicial);
  return { estado, accion, pendiente };
}

function Aviso({ estado }: { estado: ResultadoCfg }) {
  if (!estado.ok && !estado.error) return null;
  if (estado.error)
    return (
      <p className="rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-600">
        {estado.error}
      </p>
    );
  return (
    <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700">
      ✅ Guardado.
    </p>
  );
}

/* ── Datos del negocio ─────────────────────────────── */

export function NegocioForm({ cfg }: { cfg: Record<string, string> }) {
  const { estado, accion, pendiente } = useGuardado();
  return (
    <form action={accion} className="flex flex-col gap-3">
      <input type="hidden" name="grupo" value="negocio" />
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="nombre_negocio">Nombre del negocio</label>
          <input id="nombre_negocio" name="nombre_negocio" className="input" defaultValue={cfg.nombre_negocio ?? ""} />
        </div>
        <div>
          <label className="label" htmlFor="telefono_negocio">Teléfono</label>
          <input id="telefono_negocio" name="telefono_negocio" className="input" defaultValue={cfg.telefono_negocio ?? ""} />
        </div>
        <div className="sm:col-span-2">
          <label className="label" htmlFor="direccion_negocio">Dirección</label>
          <input id="direccion_negocio" name="direccion_negocio" className="input" defaultValue={cfg.direccion_negocio ?? ""} />
        </div>
      </div>
      <Aviso estado={estado} />
      <button className="btn btn-primary" disabled={pendiente}>
        {pendiente ? "Guardando…" : "Guardar"}
      </button>
    </form>
  );
}

/* ── Pagos / avisos ────────────────────────────────── */

export function NotificacionesForm({ cfg }: { cfg: Record<string, string> }) {
  const { estado, accion, pendiente } = useGuardado();
  return (
    <form action={accion} className="flex flex-col gap-3">
      <input type="hidden" name="grupo" value="notificaciones" />
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="yape_numero">Número de Yape</label>
          <input id="yape_numero" name="yape_numero" className="input" defaultValue={cfg.yape_numero ?? ""} placeholder="999 888 777" />
        </div>
        <div>
          <label className="label" htmlFor="yape_titular">Titular de Yape</label>
          <input id="yape_titular" name="yape_titular" className="input" defaultValue={cfg.yape_titular ?? ""} />
        </div>
        <div>
          <label className="label" htmlFor="telegram_bot_token">Token del bot de Telegram</label>
          <input id="telegram_bot_token" name="telegram_bot_token" className="input" defaultValue={cfg.telegram_bot_token ?? ""} placeholder="123456:ABC…" />
        </div>
        <div>
          <label className="label" htmlFor="telegram_chat_id">Chat ID de Telegram</label>
          <input id="telegram_chat_id" name="telegram_chat_id" className="input" defaultValue={cfg.telegram_chat_id ?? ""} placeholder="-100…" />
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input
          type="checkbox"
          name="sonido_yape"
          value="1"
          defaultChecked={cfg.sonido_yape !== "0"}
          className="h-4 w-4 accent-amber-500"
        />
        🔊 Sonido al recibir un pago
      </label>
      <Aviso estado={estado} />
      <button className="btn btn-primary" disabled={pendiente}>
        {pendiente ? "Guardando…" : "Guardar"}
      </button>
    </form>
  );
}

/* ── Correo IMAP (Yape) ────────────────────────────── */

export function ImapForm({ cfg }: { cfg: Record<string, string> }) {
  const { estado, accion, pendiente } = useGuardado();
  return (
    <form action={accion} className="flex flex-col gap-3">
      <input type="hidden" name="grupo" value="imap" />
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input
          type="checkbox"
          name="imap_enabled"
          value="1"
          defaultChecked={cfg.imap_enabled === "1"}
          className="h-4 w-4 accent-amber-500"
        />
        Activar revisión automática del correo
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <label className="label" htmlFor="imap_host">Servidor (IMAP)</label>
          <input id="imap_host" name="imap_host" className="input" defaultValue={cfg.imap_host ?? ""} placeholder="imap.gmail.com" />
        </div>
        <div>
          <label className="label" htmlFor="imap_port">Puerto</label>
          <input id="imap_port" name="imap_port" className="input" defaultValue={cfg.imap_port ?? "993"} />
        </div>
        <div>
          <label className="label" htmlFor="imap_user">Correo</label>
          <input id="imap_user" name="imap_user" className="input" defaultValue={cfg.imap_user ?? ""} />
        </div>
        <div>
          <label className="label" htmlFor="imap_pass">Contraseña / app</label>
          <input id="imap_pass" name="imap_pass" type="password" className="input" defaultValue={cfg.imap_pass ?? ""} autoComplete="off" />
        </div>
        <div>
          <label className="label" htmlFor="imap_folder">Carpeta</label>
          <input id="imap_folder" name="imap_folder" className="input" defaultValue={cfg.imap_folder ?? "INBOX"} />
        </div>
        <div className="sm:col-span-3">
          <label className="label" htmlFor="imap_remitentes">Dominios confiables del remitente</label>
          <input
            id="imap_remitentes"
            name="imap_remitentes"
            className="input"
            defaultValue={cfg.imap_remitentes ?? ""}
            placeholder="dominio-del-banco.com.pe"
          />
          <p className="mt-1 text-xs text-slate-500">
            Solo los correos de estos dominios con firma DKIM válida confirman pagos. Los demás quedan
            como &quot;sin verificar&quot; y no se aplican a ninguna venta.
          </p>
        </div>
      </div>
      <Aviso estado={estado} />
      <button className="btn btn-primary" disabled={pendiente}>
        {pendiente ? "Guardando…" : "Guardar"}
      </button>
    </form>
  );
}

/* ── Celular verificador (Yape / Plin) ─────────────── */

export function CelularForm({
  cfg,
  puedeGenerarToken,
}: {
  cfg: Record<string, string>;
  puedeGenerarToken: boolean;
}) {
  const { estado, accion, pendiente } = useGuardado();
  const [token, setToken] = useState<string | null>(null);
  const [generando, setGenerando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const configurado = Boolean(cfg.notificador_token_hash);
  const url = typeof window === "undefined" ? "" : `${window.location.origin}/api/notificador`;

  async function generar() {
    if (configurado && !confirm("El token actual dejará de funcionar y habrá que ponerlo de nuevo en el celular. ¿Continuar?")) return;
    setGenerando(true);
    setError(null);
    try {
      const r = await generarTokenCelular();
      if (r.ok && r.token) setToken(r.token);
      else setError(r.error ?? "No se pudo generar.");
    } catch {
      setError("No se pudo generar el token.");
    }
    setGenerando(false);
  }

  return (
    <div className="flex flex-col gap-4">
      {puedeGenerarToken && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn btn-ghost" onClick={generar} disabled={generando}>
              {generando ? "Generando…" : configurado ? "🔄 Cambiar token del celular" : "🔑 Generar token del celular"}
            </button>
            {error && <span className="text-sm font-semibold text-red-600">{error}</span>}
          </div>
          {token && (
            <div className="rounded-xl bg-amber-50 p-3 text-sm ring-1 ring-amber-200">
              <p className="font-bold text-amber-800">Copia estos datos en la app del celular. El token no se vuelve a mostrar.</p>
              <p className="mt-2 text-xs text-slate-500">Dirección</p>
              <code className="block break-all rounded bg-white px-2 py-1 font-mono text-xs">{url}</code>
              <p className="mt-2 text-xs text-slate-500">Token</p>
              <code className="block break-all rounded bg-white px-2 py-1 font-mono text-xs">{token}</code>
            </div>
          )}
        </div>
      )}

      <form action={accion} className="flex flex-col gap-3">
        <input type="hidden" name="grupo" value="celular" />
        <div className="sm:max-w-xs">
          <label className="label" htmlFor="verificacion_minutos">Alertar si el banco no avisa en (min)</label>
          <input
            id="verificacion_minutos"
            name="verificacion_minutos"
            type="number"
            min="1"
            max="240"
            className="input"
            defaultValue={cfg.verificacion_minutos || "15"}
          />
        </div>
        <div className="sm:max-w-xs">
          <label className="label" htmlFor="resumen_hora">Resumen del cuadre de pagos (hora)</label>
          <input
            id="resumen_hora"
            name="resumen_hora"
            type="time"
            className="input"
            defaultValue={cfg.resumen_hora ?? "21:00"}
          />
          <p className="mt-1 text-xs text-slate-500">Vacío = sin resumen diario.</p>
        </div>
        <Aviso estado={estado} />
        <button className="btn btn-primary" disabled={pendiente}>
          {pendiente ? "Guardando…" : "Guardar"}
        </button>
      </form>
    </div>
  );
}

/* ── Marcas ────────────────────────────────────────── */

type Marca = { id: number; nombre: string; precioDefecto: unknown; activo: boolean };

export function MarcasSection({ marcas }: { marcas: Marca[] }) {
  const [estado, accion, pendiente] = useActionState(guardarMarca, inicial);
  const [editando, setEditando] = useState<Marca | null>(null);

  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-2">
        {marcas.map((m) => (
          <li key={m.id} className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2">
            <div>
              <span className={`font-bold ${m.activo ? "" : "text-slate-400 line-through"}`}>
                {m.nombre}
              </span>
              <span className="ml-2 text-xs text-slate-500">
                S/ {Number(m.precioDefecto).toFixed(2)}
              </span>
            </div>
            <div className="flex gap-2">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditando(m)}>
                Editar
              </button>
            </div>
          </li>
        ))}
      </ul>

      <form action={accion} className="flex flex-col gap-3 rounded-xl bg-slate-50 p-3">
        <input type="hidden" name="id" defaultValue={editando?.id ?? ""} />
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-1">
            <label className="label" htmlFor="marca_nombre">Marca</label>
            <input id="marca_nombre" name="nombre" className="input" required defaultValue={editando?.nombre ?? ""} placeholder="Solgas" />
          </div>
          <div>
            <label className="label" htmlFor="marca_precio">Precio (S/)</label>
            <input id="marca_precio" name="precioDefecto" type="number" step="0.01" min="0" className="input" defaultValue={editando ? Number(editando.precioDefecto) : ""} />
          </div>
          <div className="flex items-end">
            <label className="flex items-center gap-2 pb-2.5 text-sm font-semibold">
              <input type="checkbox" name="activo" value="1" defaultChecked={editando ? editando.activo : true} className="h-4 w-4 accent-amber-500" />
              Activa
            </label>
          </div>
        </div>
        <Aviso estado={estado} />
        <div className="flex gap-2">
          <button className="btn btn-primary" disabled={pendiente}>
            {pendiente ? "Guardando…" : editando ? "Guardar cambios" : "+ Agregar marca"}
          </button>
          {editando && (
            <button type="button" className="btn btn-ghost" onClick={() => setEditando(null)}>
              Cancelar
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

/* ── Repartidores ──────────────────────────────────── */

type Rep = { id: number; nombre: string; telefono: string | null; activo: boolean };

export function RepartidoresSection({ reps }: { reps: Rep[] }) {
  const [estado, accion, pendiente] = useActionState(guardarRepartidor, inicial);
  const [editando, setEditando] = useState<Rep | null>(null);

  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-2">
        {reps.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2">
            <div>
              <span className={`font-bold ${r.activo ? "" : "text-slate-400 line-through"}`}>
                {r.nombre}
              </span>
              {r.telefono && <span className="ml-2 text-xs text-slate-500">{r.telefono}</span>}
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditando(r)}>
              Editar
            </button>
          </li>
        ))}
      </ul>

      <form action={accion} className="flex flex-col gap-3 rounded-xl bg-slate-50 p-3">
        <input type="hidden" name="id" defaultValue={editando?.id ?? ""} />
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="label" htmlFor="rep_nombre">Nombre</label>
            <input id="rep_nombre" name="nombre" className="input" required defaultValue={editando?.nombre ?? ""} placeholder="Adolfo" />
          </div>
          <div>
            <label className="label" htmlFor="rep_tel">Teléfono</label>
            <input id="rep_tel" name="telefono" className="input" defaultValue={editando?.telefono ?? ""} />
          </div>
          <div className="flex items-end">
            <label className="flex items-center gap-2 pb-2.5 text-sm font-semibold">
              <input type="checkbox" name="activo" value="1" defaultChecked={editando ? editando.activo : true} className="h-4 w-4 accent-amber-500" />
              Activo
            </label>
          </div>
        </div>
        <Aviso estado={estado} />
        <div className="flex gap-2">
          <button className="btn btn-primary" disabled={pendiente}>
            {pendiente ? "Guardando…" : editando ? "Guardar cambios" : "+ Agregar repartidor"}
          </button>
          {editando && (
            <button type="button" className="btn btn-ghost" onClick={() => setEditando(null)}>
              Cancelar
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
