package ua.com.barvysta.tv.offline

import android.util.Log
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream

/**
 * Answers WebView requests from the offline store.
 *
 * 1. A GET for a URL in `store/` is answered from disk (with Range support for video).
 * 2. The display page and its assets go to the network first. A good answer (200) is saved to
 *    `shell/` and sent to the WebView. If the network fails or answers 5xx, the saved copy is sent.
 * 3. Everything else (the API, other sites) is loaded by the WebView itself.
 */
class WebInterceptor(
    private val offline: OfflineStore,
    private val router: Router,
    private val documentFetcher: HttpFetcher = HttpFetcher(connectTimeoutMs = 6_000, readTimeoutMs = 15_000),
    private val assetFetcher: HttpFetcher = HttpFetcher(connectTimeoutMs = 8_000, readTimeoutMs = 30_000),
) {
    /** True after the last display page load came from the network, false after it came from disk. */
    @Volatile
    var lastDocumentFromNetwork: Boolean = false
        private set

    fun intercept(request: WebResourceRequest): WebResourceResponse? {
        val url = request.url?.toString() ?: return null
        val method = request.method ?: "GET"
        if (!method.equals("GET", ignoreCase = true)) return null
        return try {
            if (!request.isForMainFrame) {
                offline.store.get(url)?.let { return serve(offline.store, it, rangeOf(request)) }
            }
            when (router.route(url, method, request.isForMainFrame)) {
                Route.PASS -> null
                Route.SHELL_DOCUMENT -> networkFirst(url, router.documentKey, request, documentFetcher, isDocument = true)
                Route.SHELL_ASSET -> networkFirst(url, url, request, assetFetcher, isDocument = false)
            }
        } catch (e: Exception) {
            Log.w(TAG, "intercept failed for $url", e)
            null
        }
    }

    private fun networkFirst(
        url: String,
        key: String,
        request: WebResourceRequest,
        fetcher: HttpFetcher,
        isDocument: Boolean,
    ): WebResourceResponse? {
        val headers = forwardHeaders(request, url)
        val resp = try {
            fetcher.get(url, headers, followRedirects = false)
        } catch (e: IOException) {
            Log.i(TAG, "network failed for $url: ${e.message}")
            return fromShell(key, request, isDocument)
        }
        resp.use {
            storeCookies(url, resp)
            when {
                resp.status == 200 -> {
                    val mime = Mime.resolve(resp.contentType, url).let {
                        if (isDocument && Mime.split(it).first == "application/octet-stream") "text/html; charset=utf-8" else it
                    }
                    val entry = try {
                        offline.shell.put(key, mime, resp.body)
                    } catch (e: IOException) {
                        Log.w(TAG, "could not save $url", e)
                        return fromShell(key, request, isDocument)
                    }
                    if (isDocument) lastDocumentFromNetwork = true
                    return serve(offline.shell, entry, rangeOf(request))
                }
                resp.status in 300..399 -> return null // the WebView follows redirects itself
                resp.status >= 500 -> {
                    fromShell(key, request, isDocument)?.let { return it }
                    return passThrough(resp)
                }
                else -> return passThrough(resp) // 4xx and the rest: show what the server said
            }
        }
    }

    private fun fromShell(key: String, request: WebResourceRequest, isDocument: Boolean): WebResourceResponse? {
        val entry = offline.shell.get(key) ?: return null
        if (isDocument) lastDocumentFromNetwork = false
        return serve(offline.shell, entry, rangeOf(request))
    }

    private fun passThrough(resp: HttpFetcher.Response): WebResourceResponse {
        val bytes = resp.body.readBytes()
        val (mime, charset) = Mime.split(resp.contentType ?: "application/octet-stream")
        val headers = mapOf("Access-Control-Allow-Origin" to "*")
        return WebResourceResponse(mime, charset, resp.status, reasonFor(resp.status), headers, ByteArrayInputStream(bytes))
    }

    private fun serve(index: CacheIndex, entry: CacheEntry, range: String?): WebResourceResponse? {
        val file = index.fileOf(entry)
        if (!file.isFile) return null
        val size = file.length()
        val plan = ResponsePlanner.plan(size, entry.mime, range)
        val (mime, charset) = Mime.split(entry.mime)
        val body: InputStream = if (plan.length == 0L) ByteArrayInputStream(ByteArray(0)) else openSlice(file, plan.offset, plan.length)
        return WebResourceResponse(mime, charset, plan.status, plan.reason, plan.headers, body)
    }

    private fun forwardHeaders(request: WebResourceRequest, url: String): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        request.requestHeaders?.forEach { (k, v) ->
            val lk = k.lowercase()
            if (lk != "range" && lk != "accept-encoding" && lk != "if-none-match" && lk != "if-modified-since") out[k] = v
        }
        try {
            CookieManager.getInstance().getCookie(url)?.let { out["Cookie"] = it }
        } catch (_: Exception) {
        }
        return out
    }

    private fun storeCookies(url: String, resp: HttpFetcher.Response) {
        val cookies = resp.header("Set-Cookie")
        if (cookies.isEmpty()) return
        try {
            val cm = CookieManager.getInstance()
            cookies.forEach { cm.setCookie(url, it) }
        } catch (_: Exception) {
        }
    }

    private fun rangeOf(request: WebResourceRequest): String? =
        request.requestHeaders?.entries?.firstOrNull { it.key.equals("Range", ignoreCase = true) }?.value

    companion object {
        private const val TAG = "BarvystaOffline"

        fun openSlice(file: File, offset: Long, length: Long): InputStream {
            val input = FileInputStream(file)
            if (offset > 0) input.channel.position(offset)
            return LimitedInputStream(input, length)
        }

        fun reasonFor(status: Int): String = when (status) {
            200 -> "OK"
            400 -> "Bad Request"
            401 -> "Unauthorized"
            403 -> "Forbidden"
            404 -> "Not Found"
            500 -> "Internal Server Error"
            502 -> "Bad Gateway"
            503 -> "Service Unavailable"
            504 -> "Gateway Timeout"
            else -> "Status $status"
        }
    }
}

/** Reads at most [remaining] bytes from [input]. */
class LimitedInputStream(input: InputStream, private var remaining: Long) : FilterInputStream(input) {
    override fun read(): Int {
        if (remaining <= 0) return -1
        val b = super.read()
        if (b >= 0) remaining--
        return b
    }

    override fun read(b: ByteArray, off: Int, len: Int): Int {
        if (remaining <= 0) return -1
        val n = super.read(b, off, minOf(len.toLong(), remaining).toInt())
        if (n > 0) remaining -= n
        return n
    }

    override fun skip(n: Long): Long {
        val s = super.skip(minOf(n, remaining))
        remaining -= s
        return s
    }

    override fun available(): Int = minOf(super.available().toLong(), remaining).toInt()

    override fun markSupported(): Boolean = false
}
