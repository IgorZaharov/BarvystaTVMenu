package ua.com.barvysta.tv.offline

import org.junit.Assert.assertEquals
import org.junit.Test

class ByteRangeTest {
    private val size = 1000L

    @Test fun noHeaderIsFull() {
        assertEquals(RangeResult.Full, ByteRange.parse(null, size))
        assertEquals(RangeResult.Full, ByteRange.parse("  ", size))
    }

    @Test fun closedRange() = assertEquals(RangeResult.Partial(0, 99), ByteRange.parse("bytes=0-99", size))

    @Test fun openRange() = assertEquals(RangeResult.Partial(500, 999), ByteRange.parse("bytes=500-", size))

    @Test fun chromeFirstProbe() = assertEquals(RangeResult.Partial(0, 999), ByteRange.parse("bytes=0-", size))

    @Test fun endPastSizeIsClamped() = assertEquals(RangeResult.Partial(900, 999), ByteRange.parse("bytes=900-5000", size))

    @Test fun suffixRange() = assertEquals(RangeResult.Partial(900, 999), ByteRange.parse("bytes=-100", size))

    @Test fun suffixLargerThanFile() = assertEquals(RangeResult.Partial(0, 999), ByteRange.parse("bytes=-5000", size))

    @Test fun lastByte() = assertEquals(RangeResult.Partial(999, 999), ByteRange.parse("bytes=999-999", size))

    @Test fun startAtSizeIsUnsatisfiable() = assertEquals(RangeResult.Unsatisfiable, ByteRange.parse("bytes=1000-", size))

    @Test fun zeroSuffixIsUnsatisfiable() = assertEquals(RangeResult.Unsatisfiable, ByteRange.parse("bytes=-0", size))

    @Test fun emptyFileIsUnsatisfiable() = assertEquals(RangeResult.Unsatisfiable, ByteRange.parse("bytes=0-", 0))

    @Test fun ignoredForms() {
        assertEquals(RangeResult.Full, ByteRange.parse("bytes=0-10,20-30", size))
        assertEquals(RangeResult.Full, ByteRange.parse("items=0-10", size))
        assertEquals(RangeResult.Full, ByteRange.parse("bytes=abc-", size))
        assertEquals(RangeResult.Full, ByteRange.parse("bytes=50-10", size))
        assertEquals(RangeResult.Full, ByteRange.parse("bytes=", size))
    }

    @Test fun caseAndSpaces() = assertEquals(RangeResult.Partial(1, 2), ByteRange.parse(" Bytes= 1 - 2 ", size))
}

class ResponsePlannerTest {
    @Test fun fullFile() {
        val p = ResponsePlanner.plan(1000, "video/mp4", null)
        assertEquals(200, p.status)
        assertEquals("1000", p.headers["Content-Length"])
        assertEquals("bytes", p.headers["Accept-Ranges"])
        assertEquals("video/mp4", p.headers["Content-Type"])
        assertEquals(0L, p.offset)
        assertEquals(1000L, p.length)
    }

    @Test fun partial() {
        val p = ResponsePlanner.plan(1000, "video/mp4", "bytes=100-199")
        assertEquals(206, p.status)
        assertEquals("bytes 100-199/1000", p.headers["Content-Range"])
        assertEquals("100", p.headers["Content-Length"])
        assertEquals(100L, p.offset)
        assertEquals(100L, p.length)
    }

    @Test fun unsatisfiable() {
        val p = ResponsePlanner.plan(1000, "video/mp4", "bytes=2000-")
        assertEquals(416, p.status)
        assertEquals("bytes */1000", p.headers["Content-Range"])
        assertEquals(0L, p.length)
    }
}
