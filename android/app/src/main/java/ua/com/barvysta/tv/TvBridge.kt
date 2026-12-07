package ua.com.barvysta.tv

import android.webkit.JavascriptInterface
import android.webkit.WebView
import ua.com.barvysta.tv.offline.Json
import ua.com.barvysta.tv.offline.OfflineStore

/**
 * The JS bridge, visible in the page as `window.BarvystaTV`.
 * Methods run on a WebView background thread. All return values are strings, booleans or numbers,
 * because the bridge cannot return objects: lists come back as JSON text.
 * The exact signatures for the web side are in README.md ("JS bridge").
 */
class TvBridge(
    private val device: DeviceIdentity,
    private val offline: OfflineStore,
    private val webView: () -> WebView?,
    private val onRestart: () -> Unit,
) {
    @JavascriptInterface
    fun deviceId(): String = device.deviceId

    @JavascriptInterface
    fun appVersion(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun appVersionCode(): Int = BuildConfig.VERSION_CODE

    /** The saved device token, or "" when the TV is not paired. */
    @JavascriptInterface
    fun getToken(): String = device.token.orEmpty()

    /** Saves the device token. "" (or null) removes it. */
    @JavascriptInterface
    fun setToken(token: String?) {
        device.token = token?.takeUnless { it == "undefined" || it == "null" }
    }

    /**
     * The real screen, for the heartbeat and for debugging the scale. JSON text:
     * {"widthPx":1920,"heightPx":1080,"density":2.0,"cssWidth":960,"cssHeight":540}
     * cssWidth/cssHeight equal window.innerWidth/innerHeight. The page must scale its
     * 1920x1080 design to fit them: a 1366x768 TV at density 1 gives 1366x768,
     * a 1080p box at density 2 gives 960x540.
     */
    @JavascriptInterface
    fun screenInfo(): String {
        val wv = webView() ?: return "{}"
        val dm = wv.resources.displayMetrics
        val w = if (wv.width > 0) wv.width else dm.widthPixels
        val h = if (wv.height > 0) wv.height else dm.heightPixels
        val d = dm.density
        return "{\"widthPx\":$w,\"heightPx\":$h,\"density\":$d," +
            "\"cssWidth\":${Math.round(w / d)},\"cssHeight\":${Math.round(h / d)}}"
    }

    @JavascriptInterface
    fun restartApp() {
        onRestart()
    }

    /** Starts the download of [url] into the offline store. Returns false if the URL is not http(s). */
    @JavascriptInterface
    fun cachePut(url: String?): Boolean = cachePut(url, null)

    /**
     * Same as [cachePut], and when the download ends the app calls the global function
     * `window[callbackName](url, ok, error)` on the page.
     */
    @JavascriptInterface
    fun cachePut(url: String?, callbackName: String?): Boolean {
        if (url.isNullOrBlank()) return false
        val cb = callbackName?.takeIf { CALLBACK_NAME.matches(it) && it != "undefined" && it != "null" }
        return offline.put(url) { ok, error ->
            if (cb != null) callJs(cb, url, ok, error)
        }
    }

    @JavascriptInterface
    fun cacheHas(url: String?): Boolean = !url.isNullOrBlank() && offline.has(url)

    /** "pending", "done", "error" or "none". */
    @JavascriptInterface
    fun cacheState(url: String?): String = if (url.isNullOrBlank()) "none" else offline.state(url)

    /** JSON array: [{"url":"...","bytes":123,"mime":"video/mp4","savedAt":1733580000000}, ...] */
    @JavascriptInterface
    fun cacheList(): String = offline.listJson()

    @JavascriptInterface
    fun cacheRemove(url: String?): Boolean = !url.isNullOrBlank() && offline.remove(url)

    /** Bytes on disk: stored files plus the saved display page. */
    @JavascriptInterface
    fun cacheBytes(): Double = offline.totalBytes().toDouble()

    private fun callJs(callbackName: String, url: String, ok: Boolean, error: String?) {
        val wv = webView() ?: return
        val js = "(function(){var f=window[${Json.quote(callbackName)}];" +
            "if(typeof f==='function')f(${Json.quote(url)},$ok,${Json.quote(error)});})()"
        wv.post {
            try {
                wv.evaluateJavascript(js, null)
            } catch (_: Exception) {
            }
        }
    }

    private companion object {
        val CALLBACK_NAME = Regex("^[A-Za-z_$][A-Za-z0-9_$]*$")
    }
}
