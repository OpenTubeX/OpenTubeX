package org.opentubex.app.player

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.opentubex.app.player.stage.PictureGeometry

class PictureGeometryTest {
    private val box = Size(2000f, 900f)

    @Test
    fun `fits or covers its box`() {
        assertEquals(Rect(200f, 0f, 1800f, 900f), PictureGeometry.fit(box, 16f / 9))
        val covering = PictureGeometry.fit(box, 16f / 9, covers = true)
        assertEquals(2000f, covering.width, 0f)
        assertEquals(1125f, covering.height, 0.5f)
        assertEquals(1.25f, PictureGeometry.fillZoom(box, PictureGeometry.fit(box, 16f / 9))!!, 0.001f)
        assertNull("It already fills the box", PictureGeometry.fillZoom(box, Rect(0f, 0f, 2000f, 900f)))
    }

    @Test
    fun `a pinch keeps what is between the fingers there`() {
        val picture = PictureGeometry.fit(box, 16f / 9)
        val focal = Offset(400f, -200f)
        val pinch = PictureGeometry.pinch(1f, Offset.Zero, focal, focal, 2f, picture.size, PictureGeometry.MAX_ZOOM)
        assertEquals(2f, pinch.zoom, 0f)
        val zoomed = PictureGeometry.zoomed(picture, pinch.zoom, pinch.offset)
        // The point of the picture that was under the fingers, before and after.
        val part = Offset((picture.center.x + focal.x - picture.left) / picture.width, (picture.center.y + focal.y - picture.top) / picture.height)
        assertEquals(picture.center.x + focal.x, zoomed.left + part.x * zoomed.width, 0.5f)
        assertEquals(picture.center.y + focal.y, zoomed.top + part.y * zoomed.height, 0.5f)
        // Moving on never shows what is beside the picture.
        val moved = PictureGeometry.pinch(2f, pinch.offset, focal, Offset(9000f, 0f), 1f, picture.size, PictureGeometry.MAX_ZOOM)
        assertEquals(1f, moved.offset.x, 0f)
        assertEquals(1f, PictureGeometry.pinch(2f, pinch.offset, focal, focal, 0.1f, picture.size, PictureGeometry.MAX_ZOOM).zoom, 0f)
    }
}
