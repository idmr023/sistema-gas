import Link from "next/link";
import { Suspense } from "react";
import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { exigirPermiso, getPermisos } from "@/lib/auth";
import { isoAFecha, hoyISO, diasAtrasISO, fechaLarga } from "@/lib/dates";
import { num, sol } from "@/lib/money";
import { eliminarPago, liberarPago } from "@/lib/actions/ventas";
import BotonEliminar from "@/components/boton-eliminar";
import AsignarPago from "@/components/asignar-pago";
import ConfirmarPago from "@/components/confirmar-pago";

export const metadata = { title: "Pagos" };

const ORIGEN: Record<string, string> = {
  MANUAL: "Manual",
  IMAP: "Correo Yape",
  WEBHOOK: "Webhook",
  CELULAR: "Celular verificador",
};

const METODOS = ["EFECTIVO", "YAPE", "PLIN", "TRANSFERENCIA", "OTRO", "TARJETA"] as const;

export default function PagosPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense fallback={null}>
      <PagosPageContent searchParams={searchParams} />
    </Suspense>
  );
}

async function PagosPageContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sesion = await exigirPermiso("pagos");
  const puedeVerificar = (await getPermisos(sesion.rolId)).includes("verificar_pagos");
  const sp = await searchParams;
  const uno = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

  const desde = uno(sp.desde) || diasAtrasISO(14);
  const hasta = uno(sp.hasta) || hoyISO();
  const metodo = uno(sp.metodo);

  const where: Prisma.PagoWhereInput = {
    fecha: { gte: isoAFecha(desde), lte: isoAFecha(hasta) },
  };
  if ((METODOS as readonly string[]).includes(metodo)) {
    where.metodo = metodo as (typeof METODOS)[number];
  }
  // Solo lo confirmado es dinero cobrado; lo demás se muestra aparte.
  const whereCobrado: Prisma.PagoWhereInput = { ...where, estado: "CONFIRMADO" };

  const [pagos, agg, porVerificar, sinVenta] = await Promise.all([
    prisma.pago.findMany({
      where,
      include: {
        venta: { select: { id: true, clienteNombre: true, marca: { select: { nombre: true } } } },
        usuario: { select: { nombre: true } },
      },
      orderBy: [{ fecha: "desc" }, { id: "desc" }],
      take: 300,
    }),
    prisma.pago.aggregate({ where: whereCobrado, _sum: { monto: true }, _count: true }),
    prisma.pago.aggregate({ where: { ...where, estado: "POR_VERIFICAR" }, _sum: { monto: true }, _count: true }),
    prisma.pago.aggregate({
      where: { ...where, estado: "PENDIENTE", verificadoEn: { not: null } },
      _sum: { monto: true },
      _count: true,
    }),
  ]);

  const porMetodo = await prisma.pago.groupBy({
    by: ["metodo"],
    where: whereCobrado,
    _sum: { monto: true },
  });

  const ventasAbiertas = await prisma.venta.findMany({
    where: { saldo: { gt: 0 }, estado: { not: "PAGADO" } },
    select: { id: true, clienteNombre: true, saldo: true },
    orderBy: [{ fecha: "desc" }, { id: "desc" }],
    take: 40,
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold">Pagos</h1>
          <p className="text-sm text-slate-500">
            {fechaLarga(desde)} → {fechaLarga(hasta)} · {pagos.length} pago(s)
          </p>
        </div>
        <Link href="/ventas/nueva" className="btn btn-primary">
          + Nueva venta
        </Link>
      </div>

      <form method="GET" className="card grid gap-3 sm:grid-cols-4">
        <div>
          <label className="label" htmlFor="desde">Desde</label>
          <input id="desde" name="desde" type="date" defaultValue={desde} className="input" />
        </div>
        <div>
          <label className="label" htmlFor="hasta">Hasta</label>
          <input id="hasta" name="hasta" type="date" defaultValue={hasta} className="input" />
        </div>
        <div>
          <label className="label" htmlFor="metodo">Método</label>
          <select id="metodo" name="metodo" defaultValue={metodo} className="input">
            <option value="">Todos</option>
            <option value="EFECTIVO">Efectivo</option>
            <option value="YAPE">Yape</option>
            <option value="PLIN">Plin</option>
            <option value="TRANSFERENCIA">Transferencia</option>
            <option value="OTRO">Otro</option>
            <option value="TARJETA">Tarjeta</option>
          </select>
        </div>
        <div className="flex items-end">
          <button className="btn btn-ghost w-full">Filtrar</button>
        </div>
      </form>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div className="card stat">
          <span className="stat-label">Total cobrado</span>
          <span className="stat-value">{sol(num(agg._sum.monto))}</span>
        </div>
        {porVerificar._count > 0 && (
          <div className="card stat ring-2 ring-amber-300">
            <span className="stat-label">⏳ Por verificar ({porVerificar._count})</span>
            <span className="text-lg font-extrabold text-amber-700">{sol(num(porVerificar._sum.monto))}</span>
          </div>
        )}
        {sinVenta._count > 0 && (
          <div className="card stat ring-2 ring-blue-300">
            <span className="stat-label">💰 Recibido sin venta ({sinVenta._count})</span>
            <span className="text-lg font-extrabold text-blue-700">{sol(num(sinVenta._sum.monto))}</span>
          </div>
        )}
        {porMetodo.map((m) => (
          <div key={m.metodo} className="card stat">
            <span className="stat-label">{m.metodo}</span>
            <span className="text-lg font-extrabold">{sol(num(m._sum.monto))}</span>
          </div>
        ))}
      </div>

      <div className="card overflow-x-auto p-0">
        <table className="table-base min-w-[860px]">
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Venta</th>
              <th>Método</th>
              <th>Origen</th>
              <th>Referencia</th>
              <th>Estado</th>
              <th className="text-right">Monto</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {pagos.length === 0 && (
              <tr>
                <td colSpan={8} className="p-6 text-center text-slate-400">
                  Sin pagos en este rango.
                </td>
              </tr>
            )}
            {pagos.map((p) => (
              <tr key={p.id}>
                <td>{fechaLarga(p.fecha.toISOString().slice(0, 10))}</td>
                <td>
                  {p.destino ? (
                    <span className="text-xs">
                      <b>{p.destino === "INGRESO_OTRO" ? "Otro ingreso" : `Devolución gasto #${p.gastoId}`}</b>
                      <br />
                      <span className="text-slate-500">
                        {p.motivo}
                        {p.usuario ? ` · ${p.usuario.nombre}` : ""}
                      </span>
                    </span>
                  ) : (
                    <Link href={`/ventas?q=${p.venta?.clienteNombre ?? ""}`} className="font-semibold text-brand-600">
                      #{p.ventaId ?? "—"} {p.venta?.clienteNombre ?? ""}
                    </Link>
                  )}
                </td>
                <td>
                  <span
className={
                       p.metodo === "YAPE" || p.metodo === "PLIN"
                         ? "badge badge-amber"
                         : p.metodo === "EFECTIVO"
                           ? "badge badge-green"
                           : p.metodo === "TARJETA"
                             ? "badge badge-blue"
                             : "badge badge-slate"
                     }
                  >
                    {p.metodo}
                  </span>
                </td>
                <td className="text-xs text-slate-500">{ORIGEN[p.origen] ?? p.origen}</td>
                <td className="text-xs text-slate-500">{p.referencia ?? "—"}</td>
                <td>
                  {p.estado === "CONFIRMADO" ? (
                    <span className="badge badge-green">{p.verificadoEn ? "🛡️ Verificado" : "Aplicado"}</span>
                  ) : p.estado === "POR_VERIFICAR" ? (
                    <span className="badge badge-amber">⏳ Por verificar</span>
                  ) : p.verificadoEn ? (
                    <span className="badge badge-blue">Recibido · por asignar</span>
                  ) : (
                    <span className="badge badge-red">Sin verificar</span>
                  )}
                </td>
                <td className="text-right font-extrabold">{sol(num(p.monto))}</td>
                <td className="text-right whitespace-nowrap">
                  {p.estado === "POR_VERIFICAR" && puedeVerificar && (
                    <div className="mb-1 flex justify-end">
                      <ConfirmarPago pagoId={p.id} monto={num(p.monto).toFixed(2)} />
                    </div>
                  )}
                  {p.estado === "PENDIENTE" && (p.verificadoEn || puedeVerificar) && (
                    <div className="mb-1 flex justify-end">
                      <AsignarPago
                        pagoId={p.id}
                        ventas={ventasAbiertas.map((v) => ({
                          id: v.id,
                          clienteNombre: v.clienteNombre,
                          saldo: String(v.saldo),
                        }))}
                      />
                    </div>
                  )}
                  {p.verificadoEn ? (
                    // Dinero del banco: nunca se borra. El admin puede devolverlo a "por registrar".
                    puedeVerificar &&
                    (p.ventaId || p.destino) && (
                      <BotonEliminar
                        accion={liberarPago.bind(null, p.id)}
                        mensaje="¿Quitar este pago de donde está aplicado y devolverlo a «por registrar»?"
                        etiqueta="↩"
                        titulo="Liberar (corregir asignación)"
                      />
                    )
                  ) : (
                    (p.estado !== "CONFIRMADO" || puedeVerificar) && (
                      <BotonEliminar
                        accion={eliminarPago.bind(null, p.id)}
                        mensaje="¿Eliminar este pago? Se recalcula el saldo y se avisa al administrador."
                      />
                    )
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
