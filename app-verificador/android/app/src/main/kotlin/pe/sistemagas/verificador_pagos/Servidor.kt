package pe.sistemagas.verificador_pagos

import android.content.Context
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** Llamadas HTTP al sistema (POST /api/notificador). Bloqueantes: usar fuera del hilo principal. */
object Servidor {
    const val VERSION = "1.0.0"

    sealed class Respuesta {
        data class Ok(val json: JSONObject) : Respuesta()
        /** Token rechazado: no tiene sentido reintentar hasta cambiar la configuración. */
        object TokenInvalido : Respuesta()
        /** El servidor rechazó los datos: reintentar no ayuda. */
        data class Rechazado(val codigo: Int) : Respuesta()
        /** Sin red, servidor dormido o error 5xx: se reintenta más tarde. */
        /** `delAviso`: el fallo es de este aviso (5xx), no de la red; los siguientes pueden intentarse. */
        data class Reintentar(val motivo: String, val delAviso: Boolean = false) : Respuesta()
    }

    fun enviar(ctx: Context, cuerpo: JSONObject): Respuesta {
        val url = Almacen.url(ctx)
        val token = Almacen.token(ctx)
        if (url.isBlank() || token.isBlank()) return Respuesta.Reintentar("Falta configurar la dirección o el token")

        val con = try {
            URL(url).openConnection() as HttpURLConnection
        } catch (e: Exception) {
            return Respuesta.Reintentar("Dirección inválida: ${e.message}")
        }
        return try {
            con.requestMethod = "POST"
            // Render (plan gratis) tarda hasta ~1 min en despertar.
            con.connectTimeout = 30_000
            con.readTimeout = 90_000
            con.doOutput = true
            con.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            con.setRequestProperty("Authorization", "Bearer $token")
            con.outputStream.use { it.write(cuerpo.toString().toByteArray(Charsets.UTF_8)) }

            val codigo = con.responseCode
            val texto = (if (codigo < 400) con.inputStream else con.errorStream)
                ?.bufferedReader()?.use { it.readText() }.orEmpty()
            when {
                codigo in 200..299 -> Respuesta.Ok(try { JSONObject(texto) } catch (_: Exception) { JSONObject() })
                codigo == 401 -> Respuesta.TokenInvalido
                codigo in 400..499 -> Respuesta.Rechazado(codigo)
                else -> Respuesta.Reintentar("Error del servidor ($codigo)", delAviso = true)
            }
        } catch (e: IOException) {
            Respuesta.Reintentar("Sin conexión: ${e.message ?: e.javaClass.simpleName}")
        } finally {
            con.disconnect()
        }
    }

    fun ping(ctx: Context): Respuesta = enviar(
        ctx,
        JSONObject().put("tipo", "ping").put("pendientes", Almacen.pendientes(ctx)).put("version", VERSION),
    )
}
