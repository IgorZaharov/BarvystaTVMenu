package ua.com.barvysta.tv.offline

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream

class RouterTest {
    private val r = Router("https://tv.barvysta.com.ua/s")

    @Test fun displayDocument() {
        assertEquals(Route.SHELL_DOCUMENT, r.route("https://tv.barvysta.com.ua/s", "GET", true))
        assertEquals(Route.SHELL_DOCUMENT, r.route("https://tv.barvysta.com.ua/s/", "GET", true))
        assertEquals(Route.SHELL_DOCUMENT, r.route("https://tv.barvysta.com.ua/s/ABC123?x=1", "GET", true))
        assertEquals("https://tv.barvysta.com.ua/s/", r.documentKey)
    }

    /** The app opens /s/ (the server redirects /s to /s/): same page key, same routing. */
    @Test fun displayUrlWithSlash() {
        val s = Router("https://tv.barvysta.com.ua/s/")
        assertEquals("https://tv.barvysta.com.ua/s/", s.documentKey)
        assertEquals(Route.SHELL_DOCUMENT, s.route("https://tv.barvysta.com.ua/s/", "GET", true))
        assertEquals(Route.PASS, s.route("https://tv.barvysta.com.ua/sale", "GET", true))
        assertEquals(Route.SHELL_ASSET, s.route("https://tv.barvysta.com.ua/assets/a.js", "GET", false))
    }

    @Test fun otherPagesAndApiPass() {
        assertEquals(Route.PASS, r.route("https://tv.barvysta.com.ua/admin", "GET", true))
        assertEquals(Route.PASS, r.route("https://tv.barvysta.com.ua/sale", "GET", true))
        assertEquals(Route.PASS, r.route("https://tv.barvysta.com.ua/api/tv/poll", "GET", false))
        assertEquals(Route.PASS, r.route("https://tv.barvysta.com.ua/assets/a.js", "POST", false))
        assertEquals(Route.PASS, r.route("https://app.barvysta.com.ua/media/video/a.mp4", "GET", false))
        assertEquals(Route.PASS, r.route("data:text/plain,hi", "GET", false))
    }

    @Test fun assets() {
        assertEquals(Route.SHELL_ASSET, r.route("https://tv.barvysta.com.ua/assets/display-1a2b.js", "GET", false))
        assertEquals(Route.SHELL_ASSET, r.route("https://fonts.gstatic.com/s/inter/v1.woff2", "GET", false))
    }

    @Test fun localDevServer() {
        val dev = Router("http://192.168.1.10:8788/s")
        assertEquals(Route.SHELL_DOCUMENT, dev.route("http://192.168.1.10:8788/s/", "GET", true))
        assertEquals(Route.PASS, dev.route("http://192.168.1.10:9999/s/", "GET", true))
        assertTrue(dev.isSameOrigin("http://192.168.1.10:8788/admin"))
        assertFalse(dev.isSameOrigin("https://192.168.1.10:8788/s"))
    }

    @Test fun defaultPortsMatch() {
        assertTrue(r.isSameOrigin("https://TV.barvysta.com.ua:443/s"))
        assertFalse(r.isSameOrigin("https://evil.example/s"))
    }
}

class MimeTest {
    @Test fun fromUrl() {
        assertEquals("video/mp4", Mime.fromUrl("https://a/media/video/x.MP4?v=1#t"))
        assertEquals("image/webp", Mime.fromUrl("https://a/p/1.webp"))
        assertEquals("application/octet-stream", Mime.fromUrl("https://a/p/noext"))
    }

    @Test fun resolve() {
        assertEquals("video/mp4", Mime.resolve("application/octet-stream", "https://a/x.mp4"))
        assertEquals("video/mp4", Mime.resolve(null, "https://a/x.mp4"))
        assertEquals("text/html; charset=utf-8", Mime.resolve("text/html; charset=UTF-8".lowercase(), "https://a/"))
        assertEquals("image/jpeg", Mime.resolve("Image/JPEG", "https://a/x"))
    }

    @Test fun split() {
        assertEquals("text/html" to "utf-8", Mime.split("text/html; charset=utf-8"))
        assertEquals("video/mp4" to null, Mime.split("video/mp4"))
    }
}

class LimitedInputStreamTest {
    @Test fun readsOnlySlice() {
        val data = ByteArray(100) { it.toByte() }
        val s = LimitedInputStream(ByteArrayInputStream(data, 10, 90), 5)
        val out = s.readBytes()
        assertEquals(listOf<Byte>(10, 11, 12, 13, 14), out.toList())
    }
}
