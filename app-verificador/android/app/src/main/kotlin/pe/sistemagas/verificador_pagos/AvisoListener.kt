package pe.sistemagas.verificador_pagos

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONObject
import java.security.MessageDigest

/**
 * Recibe cada notificación del sistema. Solo las de Yape y las apps de banco
 * (filtradas por nombre de paquete, que otra app no puede falsificar) se
 * encolan y se envían al servidor. Android mantiene vivo este servicio
 * aunque la app esté cerrada, y lo vuelve a enlazar tras reiniciar.
 */
class AvisoListener : NotificationListenerService() {

    override fun onListenerConnected() {
        super.onListenerConnected()
        Programador.asegurarLatido(applicationContext)
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        val ctx = applicationContext
        val n = sbn.notification ?: return
        if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return

        val extras = n.extras
        val titulo = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val corto = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty()
        val largo = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString().orEmpty()
        val lineas = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)
            ?.joinToString(" ") { it.toString() }
            .orEmpty()
        val texto = listOf(largo, corto, lineas).maxByOrNull { it.length }.orEmpty()
        if (titulo.isBlank() && texto.isBlank()) return

        val paquete = sbn.packageName
        if (paquete !in Almacen.PAQUETES) {
            if (Almacen.diagnostico(ctx) && paquete != ctx.packageName) {
                Almacen.registrarDiagnostico(ctx, paquete, titulo, texto)
            }
            return
        }

        // Mismo contenido y misma hora → mismo id: el servidor descarta repetidos.
        // Se usa `when` (hora que fija el banco) y no postTime: si la app vuelve a
        // publicar la MISMA notificación (actualización), postTime cambia y
        // generaría un segundo pago. Un pago nuevo trae su propio `when`.
        val hora = if (n.`when` > 0) n.`when` else sbn.postTime
        val id = sha256("$paquete|${sbn.key}|$hora|$titulo|$texto").take(40)
        val aviso = JSONObject()
            .put("id", id)
            .put("paquete", paquete)
            .put("titulo", titulo)
            .put("texto", texto)
            .put("recibidoEn", sbn.postTime)
        Almacen.encolar(ctx, aviso)
        Programador.enviarAhora(ctx)
    }

    private fun sha256(s: String): String =
        MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }
}
