"use client";

import { useActionState, useState } from "react";
import {
  eliminarUsuario,
  guardarUsuario,
  restablecer2fa,
  restablecerContrasena,
  type ResultadoUsuario,
} from "@/lib/actions/usuarios";
import BotonEliminar from "@/components/boton-eliminar";

type Usuario = {
  id: number;
  nombre: string;
  email: string;
  rolId: number;
  rolNombre: string;
  rolRequiere2fa: boolean;
  telefono: string | null;
  activo: boolean;
  twoFactorEnabled: boolean;
};

type Rol = { id: number; nombre: string };

const inicial: ResultadoUsuario = { ok: false };

function Aviso({ estado }: { estado: ResultadoUsuario }) {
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

export default function UsuariosSection({
  usuarios,
  roles,
}: {
  usuarios: Usuario[];
  roles: Rol[];
}) {
  const [estado, submit, pendiente] = useActionState(guardarUsuario, inicial);
  const [estadoPass, submitPass, pendientePass] = useActionState(
    restablecerContrasena,
    inicial,
  );
  const [editando, setEditando] = useState<number | null>(null);
  const [nuevo, setNuevo] = useState(false);
  const [cambiandoPass, setCambiandoPass] = useState<number | null>(null);
  const [verClave, setVerClave] = useState(false);

  const usuarioEditando = editando ? usuarios.find((u) => u.id === editando) : null;
  const usuarioPass = cambiandoPass ? usuarios.find((u) => u.id === cambiandoPass) : null;
  const mostrandoForm = nuevo || usuarioEditando;

  function cerrarPass() {
    setCambiandoPass(null);
    setVerClave(false);
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Lista */}
      <section className="card">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="card-title">Usuarios registrados</h2>
          <button
            type="button"
            onClick={() => {
              setNuevo(true);
              setEditando(null);
              cerrarPass();
            }}
            className="btn btn-primary btn-sm"
          >
            ➕ Nuevo usuario
          </button>
        </div>

        <div className="card overflow-x-auto p-0">
          <table className="table-base min-w-[700px]">
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Correo</th>
                <th>Rol</th>
                <th>2FA</th>
                <th>Teléfono</th>
                <th>Estado</th>
                <th className="w-36">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {usuarios.map((u) => (
                <tr key={u.id} className={u.activo ? "" : "opacity-50"}>
                  <td className="font-bold">{u.nombre}</td>
                  <td className="text-slate-500">{u.email}</td>
                  <td>
                    <span className="badge badge-slate">{u.rolNombre}</span>
                  </td>
                  <td>
                    {u.twoFactorEnabled ? (
                      <span className="badge badge-green" title="2FA activo">
                        ✅ Activo
                      </span>
                    ) : u.rolRequiere2fa ? (
                      <span
                        className="badge badge-amber"
                        title="Su rol exige 2FA: tendrá que configurarlo al entrar"
                      >
                        ⏳ Pendiente
                      </span>
                    ) : (
                      <span
                        className="badge badge-slate"
                        title="Su rol no exige 2FA"
                      >
                        — No aplica
                      </span>
                    )}
                  </td>
                  <td className="text-slate-500">{u.telefono || "—"}</td>
                  <td>
                    {u.activo ? (
                      <span className="badge badge-emerald">Activo</span>
                    ) : (
                      <span className="badge badge-red">Inactivo</span>
                    )}
                  </td>
                  <td className="text-center">
                    <div className="flex items-center justify-center gap-1">
                      <button
                        type="button"
                        title={`Cambiar la contraseña de ${u.nombre}`}
                        onClick={() => {
                          setCambiandoPass(cambiandoPass === u.id ? null : u.id);
                          setVerClave(false);
                          setEditando(null);
                          setNuevo(false);
                        }}
                        className="btn btn-ghost btn-sm"
                      >
                        🔒
                      </button>
                      {u.twoFactorEnabled && (
                        <BotonEliminar
                          accion={() => restablecer2fa(u.id)}
                          mensaje={`¿Restablecer el 2FA de ${u.nombre}? Tendrá que configurarlo de nuevo al entrar.`}
                          etiqueta="🔑"
                          titulo="Restablecer 2FA"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditando(u.id);
                          setNuevo(false);
                          cerrarPass();
                        }}
                        className="btn btn-ghost btn-sm"
                        title={`Editar ${u.nombre}`}
                      >
                        ✏️
                      </button>
                      {u.activo && (
                        <BotonEliminar
                          accion={() => eliminarUsuario(u.id)}
                          mensaje={`¿Desactivar al usuario ${u.nombre}?`}
                        />
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          🔒 cambia la contraseña de un usuario · 🔑 borra su 2FA para que lo
          reconfigure por QR al entrar · ✏️ edita sus datos.
        </p>
      </section>

      {/* Cambio de contraseña */}
      {usuarioPass && (
        <section className="card">
          <h2 className="card-title">🔒 Cambiar contraseña · {usuarioPass.nombre}</h2>
          {estadoPass.ok ? (
            <div className="flex flex-col gap-3">
              <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700">
                ✅ Contraseña actualizada. {usuarioPass.nombre} deberá cambiarla
                en su próximo inicio de sesión.
              </p>
              <div>
                <button type="button" onClick={cerrarPass} className="btn btn-ghost">
                  Cerrar
                </button>
              </div>
            </div>
          ) : (
            <form action={submitPass} data-form="password" className="flex flex-col gap-3">
              <input type="hidden" name="id" value={usuarioPass.id} />

              <div className="max-w-md">
                <label className="label" htmlFor="pass-nueva">
                  Nueva contraseña
                </label>
                <div className="flex gap-2">
                  <input
                    id="pass-nueva"
                    name="password"
                    type={verClave ? "text" : "password"}
                    className="input"
                    required
                    minLength={8}
                    maxLength={128}
                    placeholder="Mínimo 8 caracteres"
                    autoComplete="new-password"
                  />
                  <button
                    type="button"
                    onClick={() => setVerClave((v) => !v)}
                    className="btn btn-ghost btn-sm shrink-0"
                    title={verClave ? "Ocultar" : "Mostrar"}
                  >
                    {verClave ? "🙈" : "👁"}
                  </button>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Al guardarla, {usuarioPass.nombre} tendrá que elegir otra al
                  entrar. Comunícasela por un canal seguro.
                </p>
              </div>

              {estadoPass.error && (
                <p className="rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-600">
                  {estadoPass.error}
                </p>
              )}

              <div className="flex gap-2">
                <button type="submit" disabled={pendientePass} className="btn btn-primary">
                  {pendientePass ? "Guardando…" : "Guardar contraseña"}
                </button>
                <button type="button" onClick={cerrarPass} className="btn btn-ghost">
                  Cancelar
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* Formulario */}
      {mostrandoForm && (
        <section className="card">
          <h2 className="card-title">
            {usuarioEditando
              ? `✏️ Editar: ${usuarioEditando.nombre}`
              : "➕ Nuevo usuario"}
          </h2>
          <form action={submit} data-form="usuario" className="flex flex-col gap-3">
            <input type="hidden" name="id" value={usuarioEditando?.id ?? ""} />

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="u-nombre">Nombre</label>
                <input
                  id="u-nombre"
                  name="nombre"
                  className="input"
                  required
                  maxLength={60}
                  defaultValue={usuarioEditando?.nombre ?? ""}
                  placeholder="Nombre del usuario"
                />
              </div>
              <div>
                <label className="label" htmlFor="u-email">Correo</label>
                <input
                  id="u-email"
                  name="email"
                  type="email"
                  className="input"
                  required
                  maxLength={120}
                  defaultValue={usuarioEditando?.email ?? ""}
                  placeholder="usuario@ejemplo.com"
                  autoComplete="email"
                />
              </div>
              <div>
                <label className="label" htmlFor="u-rol">Rol</label>
                <select
                  id="u-rol"
                  name="rolId"
                  className="input"
                  defaultValue={usuarioEditando?.rolId ?? roles[0]?.id ?? ""}
                  required
                >
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.nombre}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="u-password">
                  {usuarioEditando ? "Nueva contraseña (opcional)" : "Contraseña inicial"}
                </label>
                <input
                  id="u-password"
                  name="password"
                  type="password"
                  className="input"
                  required={!usuarioEditando}
                  minLength={8}
                  maxLength={128}
                  placeholder={
                    usuarioEditando
                      ? "Vacío = no cambiar · al guardar, se exigirá cambiarla al entrar"
                      : "Mínimo 8 caracteres"
                  }
                  autoComplete="new-password"
                />
              </div>
              <div>
                <label className="label" htmlFor="u-telefono">Teléfono</label>
                <input
                  id="u-telefono"
                  name="telefono"
                  className="input"
                  maxLength={30}
                  defaultValue={usuarioEditando?.telefono ?? ""}
                  placeholder="999 888 777"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm font-semibold">
              <input
                type="checkbox"
                name="activo"
                value="1"
                defaultChecked={usuarioEditando?.activo ?? true}
                className="h-4 w-4 accent-amber-500"
              />
              Usuario activo
            </label>

            <Aviso estado={estado} />

            <div className="flex gap-2">
              <button type="submit" disabled={pendiente} className="btn btn-primary">
                {pendiente ? "Guardando…" : "Guardar"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setNuevo(false);
                  setEditando(null);
                }}
                className="btn btn-ghost"
              >
                Cancelar
              </button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
