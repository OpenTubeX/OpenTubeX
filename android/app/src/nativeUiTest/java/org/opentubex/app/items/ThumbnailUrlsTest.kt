package org.opentubex.app.items

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.opentubex.app.items.cards.ThumbnailUrls

/** The cases of src/renderer/helpers/videoThumbnail.js. */
class ThumbnailUrlsTest {
    private val base = "https://i.ytimg.com/vi/abcdefghijk"

    @Test
    fun picksTheSizeForTheSlotAndConnection() {
        assertEquals("$base/maxresdefault.jpg", ThumbnailUrls.preferred("$base/hqdefault.jpg", dataSaver = false, width = 1080))
        assertEquals("$base/mqdefault.jpg", ThumbnailUrls.preferred("$base/hqdefault.jpg", dataSaver = false, width = 300))
        assertEquals("$base/mqdefault.jpg", ThumbnailUrls.preferred("$base/maxresdefault.jpg", dataSaver = true, width = 1080))
        // Chosen frames, portraits and other sites keep their address.
        assertEquals("$base/hq2.jpg", ThumbnailUrls.preferred("$base/hq2.jpg", dataSaver = true, width = 300))
        assertEquals("$base/oardefault.jpg?x=1", ThumbnailUrls.preferred("$base/oardefault.jpg?x=1", dataSaver = false, width = 300))
        assertEquals("https://example.org/a.jpg", ThumbnailUrls.preferred("//example.org/a.jpg", dataSaver = false, width = null))
        assertEquals("https://yt3.ggpht.com/x", ThumbnailUrls.preferred("https://yt4.ggpht.com/x", dataSaver = false, width = null))
    }

    @Test
    fun stepsDownWhereAVideoLacksASize() {
        assertEquals("$base/sddefault.webp?a=b", ThumbnailUrls.smaller("$base/maxresdefault.webp?a=b"))
        assertEquals("$base/oar2.jpg", ThumbnailUrls.smaller("$base/oardefault.jpg"))
        assertNull(ThumbnailUrls.smaller("$base/mqdefault.jpg"))
        // It is remembered for all tests, so none of the others may ask for this video.
        val other = "https://i.ytimg.com/vi/lmnopqrstuv"
        ThumbnailUrls.rememberMissing("$other/maxresdefault.jpg", "$other/sddefault.jpg")
        assertEquals("$other/sddefault.jpg", ThumbnailUrls.preferred("$other/maxresdefault.jpg", dataSaver = false, width = 1080))
    }

    @Test
    fun recognizesTheGrayPlaceholder() {
        assertTrue(ThumbnailUrls.isPlaceholder("$base/maxresdefault.jpg", 120, 90))
        assertFalse(ThumbnailUrls.isPlaceholder("$base/maxresdefault.jpg", 1280, 720))
        assertTrue(ThumbnailUrls.isPlaceholder("$base/sddefault.jpg", 120, 90))
        assertFalse(ThumbnailUrls.isPlaceholder("$base/sddefault.jpg", 640, 480))
        assertFalse(ThumbnailUrls.isPlaceholder("https://example.org/a.jpg", 120, 90))
    }
}
