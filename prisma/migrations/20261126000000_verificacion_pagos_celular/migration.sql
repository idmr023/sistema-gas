-- AlterEnum
ALTER TYPE "MetodoPago" ADD VALUE 'PLIN';

-- AlterEnum
ALTER TYPE "OrigenPago" ADD VALUE 'CELULAR';

-- AlterEnum
ALTER TYPE "EstadoPago" ADD VALUE 'POR_VERIFICAR';

-- AlterTable
ALTER TABLE "pagos" ADD COLUMN     "alertado_en" TIMESTAMP(3),
ADD COLUMN     "verificado_en" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "avisos_pago" (
    "id" SERIAL NOT NULL,
    "clave_unica" TEXT NOT NULL,
    "paquete" TEXT NOT NULL,
    "app" TEXT,
    "titulo" TEXT,
    "texto" TEXT,
    "recibido_en" TIMESTAMP(3) NOT NULL,
    "monto" DECIMAL(10,2),
    "pagador" TEXT,
    "referencia" TEXT,
    "resultado" TEXT NOT NULL,
    "pago_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "avisos_pago_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "avisos_pago_clave_unica_key" ON "avisos_pago"("clave_unica");

-- CreateIndex
CREATE INDEX "avisos_pago_created_at_idx" ON "avisos_pago"("created_at");

-- CreateIndex
CREATE INDEX "avisos_pago_pago_id_idx" ON "avisos_pago"("pago_id");

-- CreateIndex
CREATE INDEX "pagos_estado_created_at_idx" ON "pagos"("estado", "created_at");

-- AddForeignKey
ALTER TABLE "avisos_pago" ADD CONSTRAINT "avisos_pago_pago_id_fkey" FOREIGN KEY ("pago_id") REFERENCES "pagos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

