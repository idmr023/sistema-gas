package pe.sistemagas.verificador_pagos

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

/**
 * Estado persistente de la app (SharedPreferences privadas):
 * configuración, cola de avisos por enviar e historial para la pantalla.
 * Todo acceso a la cola pasa por este objeto sincronizado: el listener
 * agrega y el worker quita desde hilos distintos.
 */
object Almacen {
    private const val PREFS = "verificador"
    private const val MAX_COLA = 500
    private const val MAX_HISTORIAL = 40

    /** Apps cuyas notificaciones se reenvían (deben coincidir con el servidor). */
    val PAQUETES = mapOf(
        "com.bcp.innovacxion.yapeapp" to "Yape",
        "pe.com.interbank.mobilebanking" to "Interbank",
        "com.bbva.nxt_peru" to "BBVA",
        "pe.com.scotiabank.blpm.android.client" to "Scotiabank",
    )

    private fun prefs(ctx: Context): SharedPreferences =
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    // ── Configuración ───────────────────────────────────────────

    fun url(ctx: Context): String = prefs(ctx).getString("url", "") ?: ""
    fun token(ctx: Context): String = prefs(ctx).getString("token", "") ?: ""

    fun guardarConfig(ctx: Context, url: String, token: String?) {
        val e = prefs(ctx).edit()
        e.putString("url", url.trim())
        if (!token.isNullOrBlank()) e.putString("token", token.trim())
        e.remove("ultimo_error")
        e.apply()
    }

    fun diagnostico(ctx: Context): Boolean = prefs(ctx).getBoolean("diagnostico", false)
    fun setDiagnostico(ctx: Context, activo: Boolean) {
        val e = prefs(ctx).edit()
        e.putBoolean("diagnostico", activo)
        if (!activo) e.remove("diagnostico_lista")
        e.apply()
    }

    // ── Estado del último envío ─────────────────────────────────

    fun marcarContacto(ctx: Context) {
        prefs(ctx).edit().putLong("ultimo_contacto", System.currentTimeMillis()).remove("ultimo_error").apply()
    }

    fun marcarError(ctx: Context, mensaje: String) {
        prefs(ctx).edit().putString("ultimo_error", mensaje).putLong("ultimo_error_en", System.currentTimeMillis()).apply()
    }

    fun ultimoContacto(ctx: Context): Long = prefs(ctx).getLong("ultimo_contacto", 0L)
    fun ultimoError(ctx: Context): String? = prefs(ctx).getString("ultimo_error", null)

    // ── Cola de avisos ──────────────────────────────────────────

    @Synchronized
    fun encolar(ctx: Context, aviso: JSONObject) {
        val cola = leer(ctx, "cola")
        for (i in 0 until cola.length()) {
            if (cola.getJSONObject(i).optString("id") == aviso.optString("id")) return
        }
        cola.put(aviso)
        while (cola.length() > MAX_COLA) cola.remove(0)
        escribir(ctx, "cola", cola)
        agregarHistorial(ctx, aviso, "PENDIENTE")
    }

    @Synchronized
    fun cola(ctx: Context): List<JSONObject> {
        val cola = leer(ctx, "cola")
        return (0 until cola.length()).map { cola.getJSONObject(it) }
    }

    @Synchronized
    fun quitar(ctx: Context, id: String, resultado: String) {
        val cola = leer(ctx, "cola")
        val nueva = JSONArray()
        for (i in 0 until cola.length()) {
            val a = cola.getJSONObject(i)
            if (a.optString("id") != id) nueva.put(a)
        }
        escribir(ctx, "cola", nueva)
        actualizarHistorial(ctx, id, resultado)
    }

    @Synchronized
    fun pendientes(ctx: Context): Int = leer(ctx, "cola").length()

    // ── Historial (solo para mostrar) ───────────────────────────

    @Synchronized
    fun historial(ctx: Context): List<Map<String, Any?>> = lista(ctx, "historial")

    private fun agregarHistorial(ctx: Context, aviso: JSONObject, estado: String) {
        val h = leer(ctx, "historial")
        val fila = JSONObject()
            .put("id", aviso.optString("id"))
            .put("app", PAQUETES[aviso.optString("paquete")] ?: aviso.optString("paquete"))
            .put("texto", listOf(aviso.optString("titulo"), aviso.optString("texto")).filter { it.isNotBlank() }.joinToString(" — "))
            .put("hora", aviso.optLong("recibidoEn"))
            .put("estado", estado)
        escribir(ctx, "historial", recortar(h, fila, MAX_HISTORIAL))
    }

    private fun actualizarHistorial(ctx: Context, id: String, estado: String) {
        val h = leer(ctx, "historial")
        for (i in 0 until h.length()) {
            val f = h.getJSONObject(i)
            if (f.optString("id") == id) f.put("estado", estado)
        }
        escribir(ctx, "historial", h)
    }

    // ── Diagnóstico: notificaciones de cualquier app, solo locales ──

    @Synchronized
    fun registrarDiagnostico(ctx: Context, paquete: String, titulo: String, texto: String) {
        val l = leer(ctx, "diagnostico_lista")
        val fila = JSONObject()
            .put("paquete", paquete)
            .put("texto", listOf(titulo, texto).filter { it.isNotBlank() }.joinToString(" — ").take(300))
            .put("hora", System.currentTimeMillis())
        escribir(ctx, "diagnostico_lista", recortar(l, fila, 25))
    }

    @Synchronized
    fun diagnosticoLista(ctx: Context): List<Map<String, Any?>> = lista(ctx, "diagnostico_lista")

    // ── Utilidades ──────────────────────────────────────────────

    /** Inserta al inicio y recorta al máximo. */
    private fun recortar(arr: JSONArray, fila: JSONObject, max: Int): JSONArray {
        val nueva = JSONArray().put(fila)
        for (i in 0 until minOf(arr.length(), max - 1)) nueva.put(arr.get(i))
        return nueva
    }

    private fun lista(ctx: Context, clave: String): List<Map<String, Any?>> {
        val arr = leer(ctx, clave)
        return (0 until arr.length()).map { i ->
            val o = arr.getJSONObject(i)
            o.keys().asSequence().associateWith { k -> o.opt(k) }
        }
    }

    private fun leer(ctx: Context, clave: String): JSONArray =
        try { JSONArray(prefs(ctx).getString(clave, "[]")) } catch (_: Exception) { JSONArray() }

    private fun escribir(ctx: Context, clave: String, arr: JSONArray) {
        prefs(ctx).edit().putString(clave, arr.toString()).commit()
    }
}
