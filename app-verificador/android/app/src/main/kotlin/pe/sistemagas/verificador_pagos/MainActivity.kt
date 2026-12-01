package pe.sistemagas.verificador_pagos

import android.annotation.SuppressLint
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import android.service.notification.NotificationListenerService
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import kotlin.concurrent.thread

/** Puente entre la pantalla (Flutter) y la parte nativa que hace el trabajo real. */
class MainActivity : FlutterActivity() {

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "pe.sistemagas/verificador")
            .setMethodCallHandler { call, result ->
                val ctx = applicationContext
                when (call.method) {
                    "estado" -> result.success(estado())
                    "guardar" -> {
                        Almacen.guardarConfig(ctx, call.argument<String>("url").orEmpty(), call.argument<String>("token"))
                        Programador.asegurarLatido(ctx)
                        Programador.enviarForzado(ctx)
                        result.success(true)
                    }
                    "probar" -> thread {
                        val r = Servidor.ping(ctx)
                        val (ok, msg) = when (r) {
                            is Servidor.Respuesta.Ok -> { Almacen.marcarContacto(ctx); true to "Conectado con el sistema" }
                            Servidor.Respuesta.TokenInvalido -> false to "Token inválido"
                            is Servidor.Respuesta.Rechazado -> false to "El servidor respondió ${r.codigo}"
                            is Servidor.Respuesta.Reintentar -> false to r.motivo
                        }
                        if (!ok) Almacen.marcarError(ctx, msg)
                        runOnUiThread { result.success(mapOf("ok" to ok, "mensaje" to msg)) }
                    }
                    "enviarAhora" -> { Programador.enviarAhora(ctx); result.success(true) }
                    "abrirPermiso" -> {
                        startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
                        result.success(true)
                    }
                    "abrirBateria" -> { pedirSinOptimizacion(); result.success(true) }
                    "diagnostico" -> {
                        Almacen.setDiagnostico(ctx, call.argument<Boolean>("activo") == true)
                        result.success(true)
                    }
                    else -> result.notImplemented()
                }
            }
    }

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        // Android 13+: permiso para mostrar "✅ Pago confirmado". Se pide una vez al abrir.
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU &&
            checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 1)
        }
    }

    override fun onResume() {
        super.onResume()
        // Algunos fabricantes cortan el servicio: al abrir la app se vuelve a enlazar.
        if (tienePermiso()) {
            NotificationListenerService.requestRebind(ComponentName(this, AvisoListener::class.java))
            Programador.asegurarLatido(applicationContext)
        }
    }

    private fun tienePermiso(): Boolean {
        val activos = Settings.Secure.getString(contentResolver, "enabled_notification_listeners").orEmpty()
        return activos.split(":").any { ComponentName.unflattenFromString(it)?.packageName == packageName }
    }

    private fun sinOptimizacion(): Boolean =
        (getSystemService(POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(packageName)

    @SuppressLint("BatteryLife") // app de uso interno, no se publica en Play Store
    private fun pedirSinOptimizacion() {
        if (sinOptimizacion()) return
        startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
    }

    private fun estado(): Map<String, Any?> {
        val ctx = applicationContext
        return mapOf(
            "permiso" to tienePermiso(),
            "bateriaOk" to sinOptimizacion(),
            "url" to Almacen.url(ctx),
            "tokenConfigurado" to Almacen.token(ctx).isNotBlank(),
            "pendientes" to Almacen.pendientes(ctx),
            "ultimoContacto" to Almacen.ultimoContacto(ctx),
            "ultimoError" to Almacen.ultimoError(ctx),
            "historial" to Almacen.historial(ctx),
            "diagnostico" to Almacen.diagnostico(ctx),
            "diagnosticoLista" to Almacen.diagnosticoLista(ctx),
            "apps" to Almacen.PAQUETES.values.toList(),
        )
    }
}
