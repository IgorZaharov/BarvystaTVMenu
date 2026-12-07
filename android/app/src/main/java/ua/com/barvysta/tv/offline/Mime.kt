package ua.com.barvysta.tv.offline

import java.util.Locale

object Mime {
    private val byExt = mapOf(
        "mp4" to "video/mp4",
        "m4v" to "video/mp4",
        "webm" to "video/webm",
        "mov" to "video/quicktime",
        "jpg" to "image/jpeg",
        "jpeg" to "image/jpeg",
        "png" to "image/png",
        "webp" to "image/webp",
        "avif" to "image/avif",
        "gif" to "image/gif",
        "svg" to "image/svg+xml",
        "ico" to "image/x-icon",
        "json" to "application/json",
        "js" to "text/javascript",
        "mjs" to "text/javascript",
        "css" to "text/css",
        "html" to "text/html",
        "htm" to "text/html",
        "txt" to "text/plain",
        "woff2" to "font/woff2",
        "woff" to "font/woff",
        "ttf" to "font/ttf",
        "otf" to "font/otf",
    )

    private val extByMime = mapOf(
        "video/mp4" to ".mp4",
        "video/webm" to ".webm",
        "video/quicktime" to ".mov",
        "image/jpeg" to ".jpg",
        "image/png" to ".png",
        "image/webp" to ".webp",
        "image/avif" to ".avif",
        "image/gif" to ".gif",
        "image/svg+xml" to ".svg",
        "application/json" to ".json",
        "text/javascript" to ".js",
        "application/javascript" to ".js",
        "text/css" to ".css",
        "text/html" to ".html",
        "font/woff2" to ".woff2",
        "font/woff" to ".woff",
        "font/ttf" to ".ttf",
    )

    /** MIME type from the file extension of the URL path, or application/octet-stream. */
    fun fromUrl(url: String): String {
        val path = url.substringBefore('#').substringBefore('?')
        val last = path.substringAfterLast('/')
        val ext = last.substringAfterLast('.', "").lowercase(Locale.ROOT)
        return byExt[ext] ?: "application/octet-stream"
    }

    /**
     * The type to store: the server's Content-Type when it is useful, else a guess from the URL.
     * Keeps a charset parameter (text files need it).
     */
    fun resolve(contentType: String?, url: String): String {
        val ct = contentType?.trim().orEmpty()
        val base = ct.substringBefore(';').trim().lowercase(Locale.ROOT)
        if (base.isEmpty() || base == "application/octet-stream" || base == "binary/octet-stream") return fromUrl(url)
        val charset = charsetOf(ct)
        return if (charset != null) "$base; charset=$charset" else base
    }

    /** Splits "text/html; charset=utf-8" into ("text/html", "utf-8"). */
    fun split(mime: String): Pair<String, String?> =
        mime.substringBefore(';').trim() to charsetOf(mime)

    fun extensionFor(mime: String): String = extByMime[split(mime).first.lowercase(Locale.ROOT)] ?: ".bin"

    private fun charsetOf(ct: String): String? =
        ct.split(';').drop(1).map { it.trim() }
            .firstOrNull { it.startsWith("charset=", ignoreCase = true) }
            ?.substringAfter('=')?.trim('"', ' ')?.takeIf { it.isNotEmpty() }
}
