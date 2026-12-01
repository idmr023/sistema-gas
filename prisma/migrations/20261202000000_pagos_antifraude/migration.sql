-- CreateEnum
CREATE TYPE "DestinoPago" AS ENUM ('INGRESO_OTRO', 'DEVOLUCION_GASTO');

-- DropForeignKey
ALTER TABLE "pagos" DROP CONSTRAINT "pagos_venta_id_fkey";

-- AlterTable
ALTER TABLE "pagos" ADD COLUMN     "aplicado_en" TIMESTAMP(3),
ADD COLUMN     "destino" "DestinoPago",
ADD COLUMN     "gasto_id" INTEGER,
ADD COLUMN     "motivo" TEXT,
ADD COLUMN     "usuario_id" INTEGER;

-- AlterTable
ALTER TABLE "ventas" ADD COLUMN     "usuario_id" INTEGER;

-- AddForeignKey
ALTER TABLE "ventas" ADD CONSTRAINT "ventas_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagos" ADD CONSTRAINT "pagos_venta_id_fkey" FOREIGN KEY ("venta_id") REFERENCES "ventas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagos" ADD CONSTRAINT "pagos_gasto_id_fkey" FOREIGN KEY ("gasto_id") REFERENCES "gastos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagos" ADD CONSTRAINT "pagos_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

