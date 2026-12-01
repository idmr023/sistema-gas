-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "EstadoVenta" AS ENUM ('PENDIENTE', 'PARCIAL', 'PAGADO');

-- CreateEnum
CREATE TYPE "MetodoPago" AS ENUM ('EFECTIVO', 'YAPE', 'TRANSFERENCIA', 'OTRO', 'TARJETA', 'PLIN');

-- CreateEnum
CREATE TYPE "OrigenPago" AS ENUM ('MANUAL', 'IMAP', 'WEBHOOK', 'CELULAR');

-- CreateEnum
CREATE TYPE "EstadoPago" AS ENUM ('PENDIENTE', 'CONFIRMADO', 'POR_VERIFICAR');

-- CreateEnum
CREATE TYPE "TipoNotificacion" AS ENUM ('INFO', 'VENTA', 'YAPE', 'ALERTA');

-- CreateEnum
CREATE TYPE "EstadoCaja" AS ENUM ('ABIERTA', 'CERRADA');

-- CreateEnum
CREATE TYPE "TipoGasto" AS ENUM ('ALMUERZO', 'TRANSPORTE', 'MANTENIMIENTO', 'OTRO');

-- CreateTable
CREATE TABLE "marcas" (
    "id" SERIAL NOT NULL,
    "nombre" TEXT NOT NULL,
    "precioDefecto" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "marcas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "repartidores" (
    "id" SERIAL NOT NULL,
    "nombre" TEXT NOT NULL,
    "telefono" TEXT,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "repartidores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clientes" (
    "id" SERIAL NOT NULL,
    "nombre" TEXT NOT NULL,
    "direccion" TEXT,
    "telefono" TEXT,
    "notas" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "clientes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" SERIAL NOT NULL,
    "nombre" TEXT NOT NULL,
    "requiere_2fa" BOOLEAN NOT NULL DEFAULT false,
    "puede_login" BOOLEAN NOT NULL DEFAULT true,
    "permisos" JSONB NOT NULL DEFAULT '[]',
    "es_sistema" BOOLEAN NOT NULL DEFAULT false,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usuarios" (
    "id" SERIAL NOT NULL,
    "nombre" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "must_change_password" BOOLEAN NOT NULL DEFAULT true,
    "rol_id" INTEGER NOT NULL DEFAULT 1,
    "telefono" TEXT,
    "two_factor_secret" TEXT,
    "two_factor_enabled" BOOLEAN NOT NULL DEFAULT false,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "usuarios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ventas" (
    "id" SERIAL NOT NULL,
    "fecha" DATE NOT NULL,
    "cliente_id" INTEGER,
    "cliente_nombre" TEXT,
    "direccion" TEXT,
    "telefono" TEXT,
    "premium" BOOLEAN NOT NULL DEFAULT false,
    "marca_id" INTEGER,
    "cantidad" INTEGER NOT NULL DEFAULT 1,
    "valor_unitario" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "a_cuenta" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "saldo" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "estado" "EstadoVenta" NOT NULL DEFAULT 'PENDIENTE',
    "prestado" BOOLEAN NOT NULL DEFAULT false,
    "regresado" BOOLEAN NOT NULL DEFAULT false,
    "repartidor_id" INTEGER,
    "notas" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ventas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pagos" (
    "id" SERIAL NOT NULL,
    "fecha" DATE NOT NULL,
    "venta_id" INTEGER,
    "monto" DECIMAL(10,2) NOT NULL,
    "metodo" "MetodoPago" NOT NULL DEFAULT 'EFECTIVO',
    "estado" "EstadoPago" NOT NULL DEFAULT 'CONFIRMADO',
    "origen" "OrigenPago" NOT NULL DEFAULT 'MANUAL',
    "referencia" TEXT,
    "pagador" TEXT,
    "nota" TEXT,
    "codigo_seguridad" TEXT,
    "verificado_en" TIMESTAMP(3),
    "alertado_en" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pagos_pkey" PRIMARY KEY ("id")
);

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
    "codigo_seguridad" TEXT,
    "resultado" TEXT NOT NULL,
    "pago_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "avisos_pago_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventario_diario" (
    "id" SERIAL NOT NULL,
    "fecha" DATE NOT NULL,
    "marca_id" INTEGER NOT NULL,
    "inicio" INTEGER NOT NULL DEFAULT 0,
    "comprados" INTEGER NOT NULL DEFAULT 0,
    "vacios" INTEGER NOT NULL DEFAULT 0,
    "notas" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inventario_diario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cajas" (
    "id" SERIAL NOT NULL,
    "fecha" DATE NOT NULL,
    "monto_apertura" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "monto_cierre" DECIMAL(10,2),
    "notas" TEXT,
    "estado" "EstadoCaja" NOT NULL DEFAULT 'ABIERTA',
    "usuario_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cajas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gastos" (
    "id" SERIAL NOT NULL,
    "fecha" DATE NOT NULL,
    "caja_id" INTEGER NOT NULL,
    "tipo" "TipoGasto" NOT NULL DEFAULT 'ALMUERZO',
    "monto" DECIMAL(10,2) NOT NULL,
    "colaboradores" TEXT,
    "descripcion" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gastos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notificaciones" (
    "id" SERIAL NOT NULL,
    "tipo" "TipoNotificacion" NOT NULL DEFAULT 'INFO',
    "titulo" TEXT NOT NULL,
    "mensaje" TEXT,
    "meta" JSONB,
    "leida" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notificaciones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "emails_procesados" (
    "id" SERIAL NOT NULL,
    "message_id" TEXT NOT NULL,
    "remitente" TEXT,
    "asunto" TEXT,
    "fecha_correo" DATE NOT NULL,
    "monto" DECIMAL(10,2),
    "referencia" TEXT,
    "pagador" TEXT,
    "crudo" TEXT,
    "pago_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "emails_procesados_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "config" (
    "clave" TEXT NOT NULL,
    "valor" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "config_pkey" PRIMARY KEY ("clave")
);

-- CreateIndex
CREATE UNIQUE INDEX "marcas_nombre_key" ON "marcas"("nombre");

-- CreateIndex
CREATE UNIQUE INDEX "repartidores_nombre_key" ON "repartidores"("nombre");

-- CreateIndex
CREATE UNIQUE INDEX "roles_nombre_key" ON "roles"("nombre");

-- CreateIndex
CREATE UNIQUE INDEX "usuarios_nombre_key" ON "usuarios"("nombre");

-- CreateIndex
CREATE UNIQUE INDEX "usuarios_email_key" ON "usuarios"("email");

-- CreateIndex
CREATE INDEX "usuarios_rol_id_idx" ON "usuarios"("rol_id");

-- CreateIndex
CREATE INDEX "ventas_fecha_idx" ON "ventas"("fecha");

-- CreateIndex
CREATE INDEX "ventas_estado_idx" ON "ventas"("estado");

-- CreateIndex
CREATE INDEX "ventas_repartidor_id_idx" ON "ventas"("repartidor_id");

-- CreateIndex
CREATE INDEX "ventas_cliente_id_idx" ON "ventas"("cliente_id");

-- CreateIndex
CREATE INDEX "pagos_fecha_idx" ON "pagos"("fecha");

-- CreateIndex
CREATE INDEX "pagos_venta_id_idx" ON "pagos"("venta_id");

-- CreateIndex
CREATE INDEX "pagos_referencia_idx" ON "pagos"("referencia");

-- CreateIndex
CREATE INDEX "pagos_estado_created_at_idx" ON "pagos"("estado", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "avisos_pago_clave_unica_key" ON "avisos_pago"("clave_unica");

-- CreateIndex
CREATE INDEX "avisos_pago_created_at_idx" ON "avisos_pago"("created_at");

-- CreateIndex
CREATE INDEX "avisos_pago_pago_id_idx" ON "avisos_pago"("pago_id");

-- CreateIndex
CREATE INDEX "inventario_diario_fecha_idx" ON "inventario_diario"("fecha");

-- CreateIndex
CREATE UNIQUE INDEX "inventario_diario_fecha_marca_id_key" ON "inventario_diario"("fecha", "marca_id");

-- CreateIndex
CREATE INDEX "cajas_fecha_idx" ON "cajas"("fecha");

-- CreateIndex
CREATE UNIQUE INDEX "cajas_fecha_key" ON "cajas"("fecha");

-- CreateIndex
CREATE INDEX "gastos_fecha_idx" ON "gastos"("fecha");

-- CreateIndex
CREATE INDEX "gastos_caja_id_idx" ON "gastos"("caja_id");

-- CreateIndex
CREATE INDEX "gastos_tipo_idx" ON "gastos"("tipo");

-- CreateIndex
CREATE INDEX "notificaciones_leida_idx" ON "notificaciones"("leida");

-- CreateIndex
CREATE INDEX "notificaciones_created_at_idx" ON "notificaciones"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "emails_procesados_message_id_key" ON "emails_procesados"("message_id");

-- AddForeignKey
ALTER TABLE "usuarios" ADD CONSTRAINT "usuarios_rol_id_fkey" FOREIGN KEY ("rol_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ventas" ADD CONSTRAINT "ventas_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "clientes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ventas" ADD CONSTRAINT "ventas_marca_id_fkey" FOREIGN KEY ("marca_id") REFERENCES "marcas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ventas" ADD CONSTRAINT "ventas_repartidor_id_fkey" FOREIGN KEY ("repartidor_id") REFERENCES "repartidores"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagos" ADD CONSTRAINT "pagos_venta_id_fkey" FOREIGN KEY ("venta_id") REFERENCES "ventas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "avisos_pago" ADD CONSTRAINT "avisos_pago_pago_id_fkey" FOREIGN KEY ("pago_id") REFERENCES "pagos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventario_diario" ADD CONSTRAINT "inventario_diario_marca_id_fkey" FOREIGN KEY ("marca_id") REFERENCES "marcas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cajas" ADD CONSTRAINT "cajas_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gastos" ADD CONSTRAINT "gastos_caja_id_fkey" FOREIGN KEY ("caja_id") REFERENCES "cajas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

