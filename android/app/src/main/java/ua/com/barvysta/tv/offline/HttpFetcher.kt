package ua.com.barvysta.tv.offline

import java.io.ByteArrayInputStream
import java.io.Closeable
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL

/** A plain HttpURLConnection GET. Pure JVM code. */
class HttpFetcher(
    private val connectTimeoutMs: Int,
    private val readTimeoutMs: Int,
) {
    class Response(
        val status: Int,
        val contentType: String?,
        val headers: Map<String, List<String>>,
        val body: InputStream,
        private val conn: HttpURLConnection,
    ) : Closeable {
        fun header(name: String): List<String> =
            headers.entries.firstOrNull { it.key?.equals(name, ignoreCase = true) == true }?.value.orEmpty()

        override fun close() {
            try {
                body.close()
            } catch (_: IOException) {
            }
            conn.disconnect()
        }
    }

    /** Opens [url]. Throws [IOException] when there is no answer (no network, timeout, DNS). */
    fun get(url: String, headers: Map<String, String>, followRedirects: Boolean): Response {
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.connectTimeout = connectTimeoutMs
        conn.readTimeout = readTimeoutMs
        conn.instanceFollowRedirects = followRedirects
        conn.useCaches = false
        for ((k, v) in headers) conn.setRequestProperty(k, v)
        try {
            val status = conn.responseCode
            val body = (if (status >= 400) conn.errorStream else conn.inputStream)
                ?: ByteArrayInputStream(ByteArray(0))
            @Suppress("UNCHECKED_CAST")
            val hdrs = conn.headerFields.filterKeys { it != null } as Map<String, List<String>>
            return Response(status, conn.contentType, hdrs, body, conn)
        } catch (e: IOException) {
            conn.disconnect()
            throw e
        }
    }
}
