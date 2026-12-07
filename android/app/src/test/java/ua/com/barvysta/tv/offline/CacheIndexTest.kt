package ua.com.barvysta.tv.offline

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.io.InputStream

class CacheIndexTest {
    @get:Rule val tmp = TemporaryFolder()

    private var now = 1_000L
    private fun index(dir: File = File(tmp.root, "store")) = CacheIndex(dir) { now }
    private fun bytes(s: String) = ByteArrayInputStream(s.toByteArray())

    @Test fun putGetAndPersist() {
        val dir = File(tmp.root, "store")
        val a = index(dir)
        val e = a.put("https://app.barvysta.com.ua/media/video/a.mp4", "video/mp4", bytes("hello"))
        assertEquals(5L, e.bytes)
        assertEquals(1_000L, e.savedAt)
        assertTrue(e.file.endsWith(".mp4"))
        assertEquals("hello", a.fileOf(e).readText())

        val b = index(dir) // reload from index.tsv
        val got = b.get("https://app.barvysta.com.ua/media/video/a.mp4")
        assertNotNull(got)
        assertEquals("video/mp4", got!!.mime)
        assertEquals(5L, b.totalBytes())
    }

    @Test fun fragmentIsIgnoredQueryIsKept() {
        val a = index()
        a.put("https://x.test/p.jpg?v=2#top", "image/jpeg", bytes("x"))
        assertTrue(a.has("https://x.test/p.jpg?v=2"))
        assertTrue(a.has("https://x.test/p.jpg?v=2#other"))
        assertFalse(a.has("https://x.test/p.jpg?v=3"))
        assertFalse(a.has("https://x.test/p.jpg"))
    }

    @Test fun replaceKeepsOneFile() {
        val dir = File(tmp.root, "store")
        val a = index(dir)
        a.put("https://x.test/s.json", "application/json", bytes("{\"v\":1}"))
        now = 2_000L
        a.put("https://x.test/s.json", "application/json", bytes("{\"v\":22}"))
        assertEquals(1, a.size())
        val e = a.get("https://x.test/s.json")!!
        assertEquals("{\"v\":22}", a.fileOf(e).readText())
        assertEquals(2_000L, e.savedAt)
        assertEquals(2, dir.listFiles()!!.size) // the file + index.tsv
    }

    @Test fun mimeChangeRemovesOldFile() {
        val dir = File(tmp.root, "store")
        val a = index(dir)
        a.put("https://x.test/f", "image/png", bytes("png"))
        a.put("https://x.test/f", "image/webp", bytes("webp"))
        assertEquals(2, dir.listFiles()!!.size)
        assertTrue(a.get("https://x.test/f")!!.file.endsWith(".webp"))
    }

    @Test fun failedCopyKeepsOldVersionAndLeavesNoTemp() {
        val dir = File(tmp.root, "store")
        val a = index(dir)
        a.put("https://x.test/v.mp4", "video/mp4", bytes("old"))
        val broken = object : InputStream() {
            var n = 0
            override fun read(): Int = if (n++ < 3) 'x'.code else throw IOException("network lost")
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                if (n++ >= 3) throw IOException("network lost")
                b[off] = 'x'.code.toByte()
                return 1
            }
        }
        try {
            a.put("https://x.test/v.mp4", "video/mp4", broken)
        } catch (_: IOException) {
        }
        assertEquals("old", a.fileOf(a.get("https://x.test/v.mp4")!!).readText())
        assertEquals(2, dir.listFiles()!!.size)
    }

    @Test fun removeDeletesFile() {
        val a = index()
        val e = a.put("https://x.test/a.png", "image/png", bytes("12345"))
        assertTrue(a.remove("https://x.test/a.png"))
        assertFalse(a.fileOf(e).exists())
        assertFalse(a.remove("https://x.test/a.png"))
        assertEquals(0L, a.totalBytes())
    }

    @Test fun reloadDropsMissingAndOrphanFiles() {
        val dir = File(tmp.root, "store")
        val a = index(dir)
        val e1 = a.put("https://x.test/1.png", "image/png", bytes("1"))
        val e2 = a.put("https://x.test/2.png", "image/png", bytes("22"))
        a.fileOf(e1).delete()
        a.fileOf(e2).writeText("truncated-or-changed")
        File(dir, "orphan.bin").writeText("x")
        File(dir, "tmp-abc.part").writeText("half")
        val b = index(dir)
        assertEquals(0, b.size())
        assertEquals(listOf("index.tsv"), dir.listFiles()!!.map { it.name })
    }

    @Test fun corruptIndexStartsEmpty() {
        val dir = File(tmp.root, "store").apply { mkdirs() }
        File(dir, "index.tsv").writeText("garbage\nmore")
        assertEquals(0, index(dir).size())
    }

    @Test fun rejectsBadUrls() {
        val a = index()
        assertThrows { a.put("file:///etc/passwd", "text/plain", bytes("x")) }
        assertThrows { a.put("https://x.test/a\tb", "text/plain", bytes("x")) }
        assertThrows { a.put("", "text/plain", bytes("x")) }
    }

    @Test fun pruneByAge() {
        val a = index()
        now = 100
        a.put("https://x.test/old.js", "text/javascript", bytes("o"))
        now = 500
        a.put("https://x.test/new.js", "text/javascript", bytes("n"))
        assertEquals(1, a.pruneSavedBefore(300))
        assertNull(a.get("https://x.test/old.js"))
        assertNotNull(a.get("https://x.test/new.js"))
    }

    @Test fun listJson() {
        val a = index()
        a.put("https://x.test/a \"q\".png", "image/png", bytes("abc"))
        assertEquals(
            "[{\"url\":\"https://x.test/a \\\"q\\\".png\",\"bytes\":3,\"mime\":\"image/png\",\"savedAt\":1000}]",
            Json.entries(a.list()),
        )
    }

    private fun assertThrows(block: () -> Unit) {
        try {
            block()
        } catch (_: IllegalArgumentException) {
            return
        }
        throw AssertionError("expected IllegalArgumentException")
    }
}
