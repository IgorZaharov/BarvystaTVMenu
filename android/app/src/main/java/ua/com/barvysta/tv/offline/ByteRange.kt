package ua.com.barvysta.tv.offline

/** The result of reading a `Range: bytes=...` request header against a file of known size. */
sealed interface RangeResult {
    /** No range, or one we ignore (several ranges, bad syntax): send the whole file with 200. */
    data object Full : RangeResult

    /** Send bytes [start]..[endInclusive] with 206. */
    data class Partial(val start: Long, val endInclusive: Long) : RangeResult {
        val length: Long get() = endInclusive - start + 1
    }

    /** The range starts after the end of the file: send 416. */
    data object Unsatisfiable : RangeResult
}

object ByteRange {
    /**
     * Parses one byte range as in RFC 9110 section 14.
     * Supports "bytes=a-b", "bytes=a-" and "bytes=-n". Several ranges are answered with the whole file,
     * which RFC 9110 allows. Media players ask for one range at a time.
     */
    fun parse(header: String?, size: Long): RangeResult {
        if (header.isNullOrBlank()) return RangeResult.Full
        val h = header.trim()
        if (!h.startsWith("bytes=", ignoreCase = true)) return RangeResult.Full
        val spec = h.substring(6).trim()
        if (spec.contains(',')) return RangeResult.Full
        val dash = spec.indexOf('-')
        if (dash < 0) return RangeResult.Full
        val a = spec.substring(0, dash).trim()
        val b = spec.substring(dash + 1).trim()
        if (a.isEmpty()) {
            // Suffix range: the last n bytes.
            val n = b.toLongOrNull() ?: return RangeResult.Full
            if (n < 0) return RangeResult.Full
            if (n == 0L || size == 0L) return RangeResult.Unsatisfiable
            return RangeResult.Partial(maxOf(0L, size - n), size - 1)
        }
        val start = a.toLongOrNull() ?: return RangeResult.Full
        if (start < 0) return RangeResult.Full
        val end = if (b.isEmpty()) null else (b.toLongOrNull() ?: return RangeResult.Full)
        if (end != null && end < start) return RangeResult.Full
        if (start >= size) return RangeResult.Unsatisfiable
        return RangeResult.Partial(start, minOf(end ?: (size - 1), size - 1))
    }
}

/** What to send for a stored file: status, headers, and which bytes of the file. */
data class ResponsePlan(
    val status: Int,
    val reason: String,
    val headers: Map<String, String>,
    val offset: Long,
    val length: Long,
)

object ResponsePlanner {
    fun plan(size: Long, mime: String, rangeHeader: String?): ResponsePlan {
        val base = linkedMapOf(
            "Content-Type" to mime,
            "Accept-Ranges" to "bytes",
            "Access-Control-Allow-Origin" to "*",
            "Cache-Control" to "no-cache",
            "X-Barvysta-Offline" to "1",
        )
        return when (val r = ByteRange.parse(rangeHeader, size)) {
            RangeResult.Full -> ResponsePlan(
                200, "OK", base + ("Content-Length" to size.toString()), 0, size,
            )
            is RangeResult.Partial -> ResponsePlan(
                206, "Partial Content",
                base + mapOf(
                    "Content-Range" to "bytes ${r.start}-${r.endInclusive}/$size",
                    "Content-Length" to r.length.toString(),
                ),
                r.start, r.length,
            )
            RangeResult.Unsatisfiable -> ResponsePlan(
                416, "Range Not Satisfiable",
                base + mapOf("Content-Range" to "bytes */$size", "Content-Length" to "0"),
                0, 0,
            )
        }
    }
}
