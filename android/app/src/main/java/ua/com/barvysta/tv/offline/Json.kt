package ua.com.barvysta.tv.offline

/** Just enough JSON writing for the bridge answers, so the code needs no library. */
object Json {
    fun quote(s: String?): String {
        if (s == null) return "null"
        val sb = StringBuilder(s.length + 2).append('"')
        for (c in s) {
            when (c) {
                '"' -> sb.append("\\\"")
                '\\' -> sb.append("\\\\")
                '\n' -> sb.append("\\n")
                '\r' -> sb.append("\\r")
                '\t' -> sb.append("\\t")
                ' ' -> sb.append("\\u2028")
                ' ' -> sb.append("\\u2029")
                else -> if (c < ' ') sb.append("\\u%04x".format(c.code)) else sb.append(c)
            }
        }
        return sb.append('"').toString()
    }

    fun entries(list: List<CacheEntry>): String =
        list.joinToString(",", "[", "]") { e ->
            "{\"url\":${quote(e.url)},\"bytes\":${e.bytes},\"mime\":${quote(e.mime)},\"savedAt\":${e.savedAt}}"
        }
}
