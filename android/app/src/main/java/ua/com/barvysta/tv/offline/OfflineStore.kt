package ua.com.barvysta.tv.offline

import java.io.File
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * The offline store of the TV app. Two directories under [root]:
 * - `store/`: files that the display page asks for with `BarvystaTV.cachePut(url)` (state, photos, videos).
 *   The app answers these URLs from disk, always, also when the network is up.
 * - `shell/`: the display page itself and its scripts, styles and fonts. Saved on every successful load,
 *   answered from disk only when the network fails.
 */
class OfflineStore(
    root: File,
    private val fetcher: HttpFetcher = HttpFetcher(connectTimeoutMs = 15_000, readTimeoutMs = 30_000),
    private val pool: ExecutorService = Executors.newFixedThreadPool(2),
) {
    val store = CacheIndex(File(root, "store"))
    val shell = CacheIndex(File(root, "shell"))

    private val inflight = HashMap<String, MutableList<(Boolean, String?) -> Unit>>()
    private val errors = ConcurrentHashMap<String, String>()

    /**
     * Starts a download of [url] into the store. A second call for a URL that is already downloading
     * joins the first one. A call for a URL that is already stored downloads it again and replaces the
     * copy when the new one is complete. [onDone] runs on a background thread.
     * Returns false if the URL cannot be stored (not http or https).
     */
    fun put(url: String, onDone: (ok: Boolean, error: String?) -> Unit = { _, _ -> }): Boolean {
        val key = CacheIndex.normalize(url)
        if (!CacheIndex.isStorableKey(key)) return false
        synchronized(inflight) {
            val waiting = inflight[key]
            if (waiting != null) {
                waiting += onDone
                return true
            }
            inflight[key] = mutableListOf(onDone)
        }
        errors.remove(key)
        pool.execute {
            var error: String? = null
            try {
                download(key)
            } catch (e: Exception) {
                error = e.message ?: e.javaClass.simpleName
                errors[key] = error
            }
            val callbacks = synchronized(inflight) { inflight.remove(key).orEmpty() }
            callbacks.forEach { cb ->
                try {
                    cb(error == null, error)
                } catch (_: Exception) {
                }
            }
        }
        return true
    }

    private fun download(key: String) {
        fetcher.get(key, mapOf("Accept" to "*/*"), followRedirects = true).use { resp ->
            if (resp.status != 200) throw IOException("HTTP ${resp.status}")
            store.put(key, Mime.resolve(resp.contentType, key), resp.body)
        }
    }

    fun has(url: String): Boolean = store.has(url)

    /** "pending", "done", "error" or "none". */
    fun state(url: String): String {
        val key = CacheIndex.normalize(url)
        synchronized(inflight) { if (inflight.containsKey(key)) return "pending" }
        if (store.has(key)) return "done"
        if (errors.containsKey(key)) return "error"
        return "none"
    }

    fun lastError(url: String): String? = errors[CacheIndex.normalize(url)]

    fun listJson(): String = Json.entries(store.list())

    fun remove(url: String): Boolean {
        errors.remove(CacheIndex.normalize(url))
        return store.remove(url)
    }

    /** Bytes on disk: the store plus the saved display page shell. */
    fun totalBytes(): Long = store.totalBytes() + shell.totalBytes()
}
