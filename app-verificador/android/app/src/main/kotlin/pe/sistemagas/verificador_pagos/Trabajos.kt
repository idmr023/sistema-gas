package pe.sistemagas.verificador_pagos

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/** Agenda los trabajos en segundo plano (sobreviven a cierres y reinicios). */
object Programador {
    private const val ENVIO = "envio-avisos"
    private const val LATIDO = "latido"

    private val conRed = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

    /** Envía la cola en cuanto haya red; si falla, reintenta con espera creciente. */
    fun enviarAhora(ctx: Context) {
        val req = OneTimeWorkRequestBuilder<EnvioWorker>()
            .setConstraints(conRed)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
        // APPEND_OR_REPLACE: si llega un aviso mientras otro envío corre, se encadena detrás.
        WorkManager.getInstance(ctx).enqueueUniqueWork(ENVIO, ExistingWorkPolicy.APPEND_OR_REPLACE, req)
    }

    /** Latido cada 15 min (mínimo de Android): el sistema sabe que el celular sigue vivo. */
    fun asegurarLatido(ctx: Context) {
        val req = PeriodicWorkRequestBuilder<LatidoWorker>(15, TimeUnit.MINUTES)
            .setConstraints(conRed)
            .build()
        WorkManager.getInstance(ctx).enqueueUniquePeriodicWork(LATIDO, ExistingPeriodicWorkPolicy.KEEP, req)
    }
}

/** Envía todos los avisos en cola, en orden. */
class EnvioWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result {
        val ctx = applicationContext
        for (aviso in Almacen.cola(ctx)) {
            val cuerpo = org.json.JSONObject(aviso.toString()).put("tipo", "aviso")
            when (val r = Servidor.enviar(ctx, cuerpo)) {
                is Servidor.Respuesta.Ok -> {
                    Almacen.marcarContacto(ctx)
                    Almacen.quitar(ctx, aviso.optString("id"), r.json.optString("resultado", "ENVIADO"))
                    // Un reenvío del mismo aviso vuelve con duplicado=true: no se notifica dos veces.
                    if (!r.json.optBoolean("duplicado")) Alertas.resultado(ctx, aviso.optString("id"), r.json)
                }
                is Servidor.Respuesta.Rechazado -> {
                    Almacen.quitar(ctx, aviso.optString("id"), "RECHAZADO (${r.codigo})")
                }
                Servidor.Respuesta.TokenInvalido -> {
                    Almacen.marcarError(ctx, "Token inválido: genera uno nuevo en Configuración del sistema")
                    return Result.failure() // se reintenta al guardar un token nuevo o con el próximo aviso
                }
                is Servidor.Respuesta.Reintentar -> {
                    Almacen.marcarError(ctx, r.motivo)
                    return Result.retry()
                }
            }
        }
        return Result.success()
    }
}

/** Latido periódico; de paso reintenta lo que haya quedado en cola. */
class LatidoWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result {
        val ctx = applicationContext
        when (val r = Servidor.ping(ctx)) {
            is Servidor.Respuesta.Ok -> Almacen.marcarContacto(ctx)
            Servidor.Respuesta.TokenInvalido -> Almacen.marcarError(ctx, "Token inválido: genera uno nuevo en Configuración del sistema")
            is Servidor.Respuesta.Rechazado -> Almacen.marcarError(ctx, "El servidor rechazó el latido (${r.codigo})")
            is Servidor.Respuesta.Reintentar -> Almacen.marcarError(ctx, r.motivo)
        }
        if (Almacen.pendientes(ctx) > 0) Programador.enviarAhora(ctx)
        return Result.success()
    }
}
