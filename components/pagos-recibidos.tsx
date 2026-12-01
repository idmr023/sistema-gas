import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { hoyISO, isoAFecha, diasAtrasISO } from "@/lib/dates";
import { num, sol } from "@/lib/money";
import AsignarPago from "./asignar-pago";
import ClasificarPago from "./clasificar-pago";

/**
 * Dinero que llegó por el banco (celular verificador / correo) y aún no tiene
 * destino. No se puede borrar: se registra como venta, se asigna a una venta
 * existente o se clasifica (otro ingreso / devolución de gasto) con motivo.
 */
export default async function PagosRecibidos() {
  const hoy = isoAFecha(hoyISO());
  const delBancoHoy = { fecha: hoy, verificadoEn: { not: null } } as const;

  const [pendientes, recibidoHoy, enVentasHoy, otrosHoy, ventasAbiertas, gastos] = await Promise.all([
    prisma.pago.findMany({
      where: { estado: "PENDIENTE", ventaId: null, destino: null, verificadoEn: { not: null } },
      orderBy: { createdAt: "asc" },
      take: 50,
    }),
    prisma.pago.aggregate({ where: delBancoHoy, _sum: { monto: true } }),
    prisma.pago.aggregate({ where: { ...delBancoHoy, ventaId: { not: null } }, _sum: { monto: true } }),
    prisma.pago.aggregate({ where: { ...delBancoHoy, destino: { not: null } }, _sum: { monto: true } }),
    prisma.venta.findMany({
      where: { saldo: { gt: 0 } },
      select: { id: true, clienteNombre: true, saldo: true },
      orderBy: [{ fecha: "desc" }, { id: "desc" }],
      take: 40,
    }),
    prisma.gasto.findMany({
      where: { fecha: { gte: isoAFecha(diasAtrasISO(30)) } },
      select: { id: true, fecha: true, tipo: true, monto: true, descripcion: true },
      orderBy: [{ fecha: "desc" }, { id: "desc" }],
      take: 40,
    }),
  ]);

  const porRegistrar = pendientes.reduce((s, p) => s + num(p.monto), 0);

  return (
    <section className="card flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="card-title !mb-0">💰 Pagos recibidos por registrar ({pendientes.length})</h2>
        <p className="text-xs text-slate-500">
          Hoy por el banco: <b>{sol(num(recibidoHoy._sum.monto))}</b> · en ventas{" "}
          <b className="text-emerald-600">{sol(num(enVentasHoy._sum.monto))}</b> · otros{" "}
          <b>{sol(num(otrosHoy._sum.monto))}</b> · por registrar{" "}
          <b className={porRegistrar > 0 ? "text-brand-600" : ""}>{sol(porRegistrar)}</b>
        </p>
      </div>

      {pendientes.length === 0 ? (
        <p className="text-sm text-slate-400">Todo el dinero recibido ya está registrado. ✅</p>
      ) : (
        <ul className="flex flex-col divide-y divide-slate-100">
          {pendientes.map((p) => (
            <li key={p.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="font-extrabold text-slate-900">
                  {sol(num(p.monto))}{" "}
                  <span className="badge badge-amber align-middle">{p.metodo}</span>
                </p>
                <p className="truncate text-xs text-slate-500">
                  {p.pagador ?? "Sin nombre"} ·{" "}
                  {p.createdAt.toLocaleString("es-PE", {
                    timeZone: "America/Lima",
                    day: "2-digit",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                  {p.codigoSeguridad ? ` · código ${p.codigoSeguridad}` : ""}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Link href={`/ventas/nueva?pago=${p.id}`} className="btn btn-primary btn-sm">
                  🧾 Registrar venta
                </Link>
                <AsignarPago
                  pagoId={p.id}
                  ventas={ventasAbiertas
                    .filter((v) => num(v.saldo) + 0.001 >= num(p.monto))
                    .map((v) => ({ id: v.id, clienteNombre: v.clienteNombre, saldo: String(v.saldo) }))}
                />
                <ClasificarPago
                  pagoId={p.id}
                  monto={num(p.monto).toFixed(2)}
                  gastos={gastos.map((g) => ({
                    id: g.id,
                    texto: `#${g.id} ${g.fecha.toISOString().slice(0, 10)} · ${g.tipo} · S/ ${num(g.monto).toFixed(2)}${
                      g.descripcion ? ` · ${g.descripcion}` : ""
                    }`,
                  }))}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
