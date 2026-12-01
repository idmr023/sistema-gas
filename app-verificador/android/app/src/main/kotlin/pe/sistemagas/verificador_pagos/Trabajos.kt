package pe.sistemagas.verificador_pagos

import android.content.Context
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
    private const val REINTENTO = "reintento-envio"

    private val conRed = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

    /**
     * Envía la cola en cuanto haya red. APPEND_OR_REPLACE: si llega un aviso
     * mientras otro envío corre, se encadena detrás. El EnvioWorker nunca queda
     * en espera (backoff) dentro de esta cadena: los reintentos van por
     * [reintentarLuego], así un aviso nuevo no se queda atascado detrás de uno fallido.
     */
    fun enviarAhora(ctx: Context) {
        val req = OneTimeWorkRequestBuilder<EnvioWorker>().setConstraints(conRed).build()
        WorkManager.getInstance(ctx).enqueueUniqueWork(ENVIO, ExistingWorkPolicy.APPEND_OR_REPLACE, req)
    }

    /** Envío pedido a mano (al guardar la configuración): descarta la cadena anterior y empieza ya. */
    fun enviarForzado(ctx: Context) {
        val wm = WorkManager.getInstance(ctx)
        wm.cancelUniqueWork(REINTENTO)
        val req = OneTimeWorkRequestBuilder<EnvioWorker>().setConstraints(conRed).build()
        wm.enqueueUniqueWork(ENVIO, ExistingWorkPolicy.REPLACE, req)
    }

    /** Programa un nuevo intento en 2 min (Render gratis tarda ~1 min en despertar). */
    fun reintentarLuego(ctx: Context) {
        val req = OneTimeWorkRequestBuilder<ReintentoWorker>()
            .setConstraints(conRed)
            .setInitialDelay(2, TimeUnit.MINUTES)
            .build()
        // KEEP: si ya hay un reintento programado, no se pospone.
        WorkManager.getInstance(ctx).enqueueUniqueWork(REINTENTO, ExistingWorkPolicy.KEEP, req)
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
        var quedanFallidos = false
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
                    return Result.success() // se reintenta al guardar un token nuevo o con el próximo aviso
                }
                is Servidor.Respuesta.Reintentar -> {
                    Almacen.marcarError(ctx, r.motivo)
                    // Error 5xx de un aviso puntual: se sigue con los demás para que no bloquee la cola.
                    if (r.delAviso) { quedanFallidos = true; continue }
                    // Sin red / config incompleta: los demás fallarían igual.
                    Programador.reintentarLuego(ctx)
                    return Result.success()
                }
            }
        }
        if (quedanFallidos) Programador.reintentarLuego(ctx)
        return Result.success()
    }
}

/** Dispara un nuevo envío de la cola tras la espera de [Programador.reintentarLuego]. */
class ReintentoWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result {
        if (Almacen.pendientes(applicationContext) > 0) Programador.enviarAhora(applicationContext)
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
