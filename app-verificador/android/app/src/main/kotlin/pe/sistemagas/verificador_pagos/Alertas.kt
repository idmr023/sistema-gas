package pe.sistemagas.verificador_pagos

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject
import java.util.Locale

/**
 * Notificaciones propias de la app: avisan en el celular lo que el sistema
 * hizo con cada pago ("✅ Pago confirmado S/ 25.00 · Venta #12").
 */
object Alertas {
    private const val CANAL = "pagos_confirmados"

    private fun asegurarCanal(ctx: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = ctx.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CANAL) != null) return
        nm.createNotificationChannel(
            NotificationChannel(CANAL, "Pagos confirmados", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Avisa cuando el sistema confirma un pago o registra dinero recibido"
            },
        )
    }

    private fun puedeNotificar(ctx: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    /** Muestra el resultado que devolvió el servidor para un aviso. */
    fun resultado(ctx: Context, avisoId: String, r: JSONObject) {
        val monto = r.optDouble("monto", Double.NaN)
        if (monto.isNaN()) return
        val soles = String.format(Locale.US, "S/ %.2f", monto)
        val pagador = r.optString("pagador").takeIf { it.isNotBlank() && it != "null" }
        val etiqueta = r.optString("etiqueta").takeIf { it.isNotBlank() }
        val ventaId = if (r.isNull("ventaId")) null else r.optInt("ventaId")

        val (titulo, detalle) = when (r.optString("resultado")) {
            "CONCILIADO" -> "✅ Pago confirmado $soles" to
                listOfNotNull(ventaId?.let { "Venta #$it" }, pagador, etiqueta).joinToString(" · ")
            "SIN_VENTA" -> "💰 Dinero recibido $soles" to
                listOfNotNull(pagador, etiqueta, "aún sin venta: se aplicará cuando el cajero la registre").joinToString(" · ")
            else -> return // DUPLICADO (ya avisado por el otro canal), IGNORADO, etc.
        }
        mostrar(ctx, avisoId.hashCode(), titulo, detalle)
    }

    private fun mostrar(ctx: Context, id: Int, titulo: String, texto: String) {
        if (!puedeNotificar(ctx)) return
        asegurarCanal(ctx)
        val abrir = PendingIntent.getActivity(
            ctx, 0,
            Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val n = NotificationCompat.Builder(ctx, CANAL)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(titulo)
            .setContentText(texto)
            .setStyle(NotificationCompat.BigTextStyle().bigText(texto))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(abrir)
            .setAutoCancel(true)
            .build()
        try {
            NotificationManagerCompat.from(ctx).notify(id, n)
        } catch (_: SecurityException) {
            // Permiso retirado entre la comprobación y el envío: no es grave.
        }
    }
}
