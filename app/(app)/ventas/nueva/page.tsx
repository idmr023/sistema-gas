import Link from "next/link";
import { Suspense } from "react";
import { prisma } from "@/lib/prisma";
import { exigirPermiso } from "@/lib/auth";
import { hoyISO, fechaLegible } from "@/lib/dates";
import VentaForm from "@/components/venta-form";

export const metadata = { title: "Nueva venta" };

export default function NuevaVentaPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense fallback={null}>
      <NuevaVentaPageContent searchParams={searchParams} />
    </Suspense>
  );
}

async function NuevaVentaPageContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await exigirPermiso("ventas");
  const sp = await searchParams;
  const pagoId = Number(Array.isArray(sp.pago) ? sp.pago[0] : sp.pago);

  const [marcas, repartidores, clientes, pago] = await Promise.all([
    prisma.marca.findMany({ where: { activo: true }, orderBy: { nombre: "asc" } }),
    prisma.repartidor.findMany({ where: { activo: true }, orderBy: { nombre: "asc" } }),
    prisma.cliente.findMany({ orderBy: { updatedAt: "desc" }, take: 300 }),
    // Venta desde un dinero ya recibido por el banco (panel "Pagos recibidos por registrar").
    Number.isInteger(pagoId) && pagoId > 0
      ? prisma.pago.findFirst({
          where: { id: pagoId, estado: "PENDIENTE", ventaId: null, destino: null, verificadoEn: { not: null } },
        })
      : null,
  ]);

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-extrabold">Nueva venta</h1>
          <p className="text-sm capitalize text-slate-500">{fechaLegible(hoyISO())}</p>
        </div>
        <Link href="/ventas" className="btn btn-ghost">
          ← Volver
        </Link>
      </div>

      <VentaForm
        marcas={marcas.map((m) => ({
          id: m.id,
          nombre: m.nombre,
          precioDefecto: Number(m.precioDefecto),
        }))}
        repartidores={repartidores}
        clientes={clientes.map((c) => ({
          id: c.id,
          nombre: c.nombre,
          direccion: c.direccion ?? "",
          telefono: c.telefono ?? "",
        }))}
        fecha={hoyISO()}
        pago={
          pago
            ? { id: pago.id, monto: Number(pago.monto), metodo: pago.metodo, pagador: pago.pagador }
            : null
        }
      />
    </div>
  );
}
