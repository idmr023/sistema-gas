import { Suspense } from "react";
import { prisma } from "@/lib/prisma";
import { minutosDesde } from "@/lib/dates";
import { exigirPermiso, getPermisos } from "@/lib/auth";
import {
  NegocioForm,
  NotificacionesForm,
  ImapForm,
  CelularForm,
  MarcasSection,
  RepartidoresSection,
} from "@/components/config-forms";
import RevisarCorreo from "@/components/revisar-correo";

export const metadata = { title: "Configuración" };

export default function ConfiguracionPage() {
  return (
    <Suspense fallback={null}>
      <ConfiguracionPageContent />
    </Suspense>
  );
}

async function ConfiguracionPageContent() {
  const sesion = await exigirPermiso("configuracion");
  const permisos = await getPermisos(sesion.rolId);

  const [filas, marcas, reps, avisos] = await Promise.all([
    prisma.config.findMany(),
    prisma.marca.findMany({ orderBy: [{ activo: "desc" }, { nombre: "asc" }] }),
    prisma.repartidor.findMany({ orderBy: { activo: "desc" } }),
    prisma.avisoPago.findMany({ orderBy: { createdAt: "desc" }, take: 15 }),
  ]);

  const cfg: Record<string, string> = {};
  for (const f of filas) cfg[f.clave] = f.valor ?? "";

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-extrabold">Configuración</h1>
        <p className="text-sm text-slate-500">Datos del negocio, avisos, acceso y catálogos.</p>
      </div>

      <section className="card">
        <h2 className="card-title">🏪 Datos del negocio</h2>
        <NegocioForm cfg={cfg} />
      </section>

      <section className="card">
        <h2 className="card-title">🟣 Pagos Yape y avisos</h2>
        <NotificacionesForm cfg={cfg} />
      </section>

      <section className="card">
        <h2 className="card-title">📱 Celular verificador (Yape / Plin)</h2>
        <p className="mb-3 text-xs text-slate-500">
          Un celular del negocio con Yape y las apps de banco reenvía cada notificación de pago recibido.
          Los pagos Yape/Plin/transferencia que registra el cajero quedan <strong>por verificar</strong> hasta
          que llega ese aviso; si no llega a tiempo, se alerta.
        </p>
        <EstadoCelular cfg={cfg} />
        <CelularForm cfg={cfg} puedeGenerarToken={permisos.includes("verificar_pagos")} />
        <div className="mt-4 border-t border-slate-100 pt-3">
          <p className="card-title">Últimos avisos recibidos</p>
          {avisos.length === 0 ? (
            <p className="text-xs text-slate-400">Aún no llega ningún aviso del celular.</p>
          ) : (
            <ul className="space-y-2 text-xs">
              {avisos.map((a) => (
                <li key={a.id} className="rounded-lg bg-slate-50 px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold">
                      {a.app ?? a.paquete} · {a.recibidoEn.toLocaleString("es-PE", { timeZone: "America/Lima" })}
                    </span>
                    <span className={RESULTADO[a.resultado]?.clase ?? "badge badge-slate"}>
                      {RESULTADO[a.resultado]?.texto ?? a.resultado}
                      {a.monto ? ` · S/ ${Number(a.monto).toFixed(2)}` : ""}
                    </span>
                  </div>
                  <p className="mt-1 break-words text-slate-500">
                    {[a.titulo, a.texto].filter(Boolean).join(" — ")}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="card">
        <h2 className="card-title">📧 Correo de Yape (IMAP)</h2>
        <p className="mb-3 text-xs text-slate-500">
          El sistema revisa el correo cada minuto: cuando llega un aviso de pago de Yape se
          registra el movimiento y suena la alerta. Requiere que el buzón reciba esos correos.
        </p>
        <ImapForm cfg={cfg} />
        <div className="mt-3 border-t border-slate-100 pt-3">
          <RevisarCorreo />
        </div>
      </section>

      <section className="card">
        <h2 className="card-title">🔒 Acceso</h2>
        <p className="text-sm text-slate-600">
          Las contraseñas se gestionan por usuario. Cada quien cambia la suya en el primer
          inicio; los roles <strong>ADMIN</strong> y <strong>DESARROLLADOR</strong> pueden
          restablecerlas y borrar el 2FA de cualquiera desde Usuarios.
        </p>
        <div className="mt-3 border-t border-slate-100 pt-3">
          <a href="/usuarios" className="text-sm font-bold text-brand-600">
            👤 Gestionar usuarios y roles →
          </a>
        </div>
      </section>

      <section className="card">
        <h2 className="card-title">🛢️ Marcas y precios</h2>
        <MarcasSection
          marcas={marcas.map((m) => ({
            id: m.id,
            nombre: m.nombre,
            precioDefecto: Number(m.precioDefecto),
            activo: m.activo,
          }))}
        />
      </section>

      <section className="card">
        <h2 className="card-title">🛵 Repartidores</h2>
        <RepartidoresSection
          reps={reps.map((r) => ({
            id: r.id,
            nombre: r.nombre,
            telefono: r.telefono,
            activo: r.activo,
          }))}
        />
      </section>
    </div>
  );
}

const RESULTADO: Record<string, { texto: string; clase: string }> = {
  CONCILIADO: { texto: "Verificó una venta", clase: "badge badge-green" },
  SIN_VENTA: { texto: "Dinero sin venta", clase: "badge badge-amber" },
  DUPLICADO: { texto: "Repetido", clase: "badge badge-slate" },
  IGNORADO: { texto: "Ignorado", clase: "badge badge-slate" },
  NO_RECONOCIDO: { texto: "App no reconocida", clase: "badge badge-red" },
  PROCESANDO: { texto: "Procesando", clase: "badge badge-blue" },
};

function EstadoCelular({ cfg }: { cfg: Record<string, string> }) {
  if (!cfg.notificador_token_hash) {
    return (
      <p className="mb-3 rounded-xl bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-600">
        ⚪ Sin configurar: genera el token y ponlo en la app del celular.
      </p>
    );
  }
  const ultimo = Date.parse(cfg.notificador_ultimo_contacto ?? "");
  if (!Number.isFinite(ultimo)) {
    return (
      <p className="mb-3 rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-700">
        🟡 Token generado, el celular aún no se conectó.
      </p>
    );
  }
  const min = minutosDesde(ultimo);
  const hora = new Date(ultimo).toLocaleString("es-PE", { timeZone: "America/Lima" });
  return min <= 35 ? (
    <p className="mb-3 rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700">
      🟢 Conectado · último contacto {hora}
    </p>
  ) : (
    <p className="mb-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-600">
      🔴 Sin conexión desde {hora} (hace {min} min)
    </p>
  );
}
