package ua.com.barvysta.tv.offline

import java.net.URI
import java.util.Locale

/** How the app answers one WebView request. */
enum class Route {
    /** The WebView loads it itself. */
    PASS,

    /** The display page (a main-frame load under the display path): network first, then the saved copy. */
    SHELL_DOCUMENT,

    /** A script, style, font or image of the display page: network first, then the saved copy. */
    SHELL_ASSET,
}

/**
 * Decides which requests belong to the app shell. Requests that are in the offline store are answered
 * before this runs (see [OfflineStore]).
 *
 * @param displayUrl the display page URL, for example https://tv.barvysta.com.ua/s
 */
class Router(displayUrl: String) {
    private val base: URI = URI(displayUrl)
    private val baseOrigin = originOf(base)
    private val basePath = base.path.orEmpty().trimEnd('/')

    /** The key under which the display page is saved, whatever its path (/s, /s/, /s/ABC123). */
    val documentKey: String = "$baseOrigin$basePath/"

    fun route(url: String, method: String, isMainFrame: Boolean): Route {
        if (!method.equals("GET", ignoreCase = true)) return Route.PASS
        val uri = try {
            URI(url)
        } catch (_: Exception) {
            return Route.PASS
        }
        val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return Route.PASS
        if (scheme != "http" && scheme != "https") return Route.PASS
        val path = uri.rawPath.orEmpty()
        if (originOf(uri) == baseOrigin) {
            if (path.startsWith("/api/") || path == "/api") return Route.PASS
            if (isMainFrame) {
                return if (path == basePath || path.startsWith("$basePath/") || basePath.isEmpty()) {
                    Route.SHELL_DOCUMENT
                } else {
                    Route.PASS
                }
            }
            return Route.SHELL_ASSET
        }
        if (!isMainFrame && uri.host?.lowercase(Locale.ROOT) in FONT_HOSTS) return Route.SHELL_ASSET
        return Route.PASS
    }

    /** True if [url] has the same origin as the display page. The app keeps the WebView on this origin. */
    fun isSameOrigin(url: String): Boolean = try {
        originOf(URI(url)) == baseOrigin
    } catch (_: Exception) {
        false
    }

    companion object {
        private val FONT_HOSTS = setOf("fonts.googleapis.com", "fonts.gstatic.com")

        fun originOf(uri: URI): String {
            val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return ""
            val host = uri.host?.lowercase(Locale.ROOT) ?: return ""
            val port = when {
                uri.port == -1 -> ""
                scheme == "https" && uri.port == 443 -> ""
                scheme == "http" && uri.port == 80 -> ""
                else -> ":${uri.port}"
            }
            return "$scheme://$host$port"
        }
    }
}
