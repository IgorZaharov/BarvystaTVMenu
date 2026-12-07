package ua.com.barvysta.tv.offline

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.util.UUID

/** One file in the offline store. [url] is the normalized key (no #fragment). */
data class CacheEntry(
    val url: String,
    val file: String,
    val mime: String,
    val bytes: Long,
    val savedAt: Long,
)

/**
 * A directory of downloaded files with a small text index (index.tsv).
 *
 * The index survives a power cut: the app writes a new index to a temporary file and then renames it.
 * A file is first written to a temporary name and renamed when it is complete, so a half-written
 * download never shows as cached. Pure JVM code (no Android types), so unit tests can run it.
 */
class CacheIndex(
    val dir: File,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private val entries = LinkedHashMap<String, CacheEntry>()
    private val indexFile = File(dir, INDEX_NAME)

    init {
        dir.mkdirs()
        load()
        reconcile()
    }

    @Synchronized
    fun get(url: String): CacheEntry? = entries[normalize(url)]

    @Synchronized
    fun has(url: String): Boolean = entries.containsKey(normalize(url))

    fun fileOf(entry: CacheEntry): File = File(dir, entry.file)

    @Synchronized
    fun list(): List<CacheEntry> = entries.values.toList()

    @Synchronized
    fun totalBytes(): Long = entries.values.sumOf { it.bytes }

    @Synchronized
    fun size(): Int = entries.size

    /**
     * Copies [input] into the store under [url]. Replaces an earlier copy only when the new one is complete.
     * Throws [IOException] if the copy fails; the earlier copy then stays.
     */
    fun put(url: String, mime: String, input: InputStream): CacheEntry {
        val key = normalize(url)
        require(isStorableKey(key)) { "URL cannot be stored: $url" }
        val tmp = File(dir, TMP_PREFIX + UUID.randomUUID() + TMP_SUFFIX)
        var bytes = 0L
        try {
            FileOutputStream(tmp).use { out ->
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    out.write(buf, 0, n)
                    bytes += n
                }
                out.fd.sync()
            }
        } catch (e: IOException) {
            tmp.delete()
            throw e
        }
        synchronized(this) {
            val name = fileNameFor(key, mime)
            val target = File(dir, name)
            try {
                moveReplacing(tmp, target)
            } catch (e: IOException) {
                tmp.delete()
                throw e
            }
            val old = entries[key]
            if (old != null && old.file != name) File(dir, old.file).delete()
            val entry = CacheEntry(key, name, mime, bytes, clock())
            entries.remove(key) // keep insertion order = save order
            entries[key] = entry
            save()
            return entry
        }
    }

    @Synchronized
    fun remove(url: String): Boolean {
        val entry = entries.remove(normalize(url)) ?: return false
        File(dir, entry.file).delete()
        save()
        return true
    }

    /** Removes entries saved before [cutoff] (epoch ms). Returns how many were removed. */
    @Synchronized
    fun pruneSavedBefore(cutoff: Long): Int {
        val old = entries.values.filter { it.savedAt < cutoff }
        if (old.isEmpty()) return 0
        old.forEach {
            entries.remove(it.url)
            File(dir, it.file).delete()
        }
        save()
        return old.size
    }

    // ---- persistence ----

    private fun load() {
        if (!indexFile.exists()) return
        val lines = try {
            indexFile.readLines(Charsets.UTF_8)
        } catch (_: IOException) {
            return
        }
        if (lines.firstOrNull() != HEADER) return
        for (line in lines.drop(1)) {
            val p = line.split('\t')
            if (p.size != 5) continue
            val bytes = p[1].toLongOrNull() ?: continue
            val savedAt = p[2].toLongOrNull() ?: continue
            if (!isSafeFileName(p[0])) continue
            entries[p[4]] = CacheEntry(url = p[4], file = p[0], mime = p[3], bytes = bytes, savedAt = savedAt)
        }
    }

    /** Drops index lines whose file is gone or has the wrong size, and deletes files the index does not know. */
    private fun reconcile() {
        var changed = false
        val it = entries.values.iterator()
        while (it.hasNext()) {
            val e = it.next()
            val f = File(dir, e.file)
            if (!f.isFile || f.length() != e.bytes) {
                f.delete()
                it.remove()
                changed = true
            }
        }
        val known = entries.values.mapTo(HashSet()) { it.file }
        dir.listFiles()?.forEach { f ->
            if (f.name == INDEX_NAME) return@forEach
            if (f.isFile && f.name !in known) f.delete()
        }
        if (changed) save()
    }

    private fun save() {
        val sb = StringBuilder(HEADER).append('\n')
        for (e in entries.values) {
            sb.append(e.file).append('\t')
                .append(e.bytes).append('\t')
                .append(e.savedAt).append('\t')
                .append(e.mime).append('\t')
                .append(e.url).append('\n')
        }
        val tmp = File(dir, INDEX_NAME + TMP_SUFFIX)
        FileOutputStream(tmp).use { out ->
            out.write(sb.toString().toByteArray(Charsets.UTF_8))
            out.fd.sync()
        }
        moveReplacing(tmp, indexFile)
    }

    companion object {
        private const val INDEX_NAME = "index.tsv"
        private const val HEADER = "barvysta-cache v1"
        private const val TMP_PREFIX = "tmp-"
        private const val TMP_SUFFIX = ".part"

        /** The store key: the URL without its #fragment. The query stays, so versioned URLs are separate files. */
        fun normalize(url: String): String {
            val trimmed = url.trim()
            val hash = trimmed.indexOf('#')
            return if (hash >= 0) trimmed.substring(0, hash) else trimmed
        }

        fun isStorableKey(key: String): Boolean =
            key.isNotEmpty() && key.none { it == '\t' || it == '\n' || it == '\r' } &&
                (key.startsWith("http://", ignoreCase = true) || key.startsWith("https://", ignoreCase = true))

        /** A stable file name: SHA-256 of the key, plus an extension from the MIME type (for easier debugging). */
        fun fileNameFor(key: String, mime: String): String {
            val digest = MessageDigest.getInstance("SHA-256").digest(key.toByteArray(Charsets.UTF_8))
            val hex = digest.joinToString("") { "%02x".format(it) }.take(40)
            return hex + Mime.extensionFor(mime)
        }

        private fun isSafeFileName(name: String) =
            name.isNotEmpty() && name.all { it.isLetterOrDigit() || it == '.' } && !name.startsWith(".")

        private fun moveReplacing(from: File, to: File) {
            try {
                Files.move(from.toPath(), to.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
            } catch (_: AtomicMoveNotSupportedException) {
                Files.move(from.toPath(), to.toPath(), StandardCopyOption.REPLACE_EXISTING)
            }
        }
    }
}
