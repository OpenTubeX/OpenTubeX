package org.opentubex.app.player.stage

import androidx.compose.ui.geometry.Rect
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.shell.tabs.TabsRule

class MiniMotionTest {
    @get:Rule
    val main = TabsRule()

    @Test
    fun `a video whose page a gesture moved aside comes back to its place`() {
        val page = Rect(0f, 200f, 1000f, 800f)
        val bar = Rect(0f, 2200f, 1000f, 2400f)
        val motion = MiniMotion(CoroutineScope(Dispatchers.Unconfined)).apply {
            barBounds = bar
            pictureInBar = Rect(20f, 20f, 220f, 120f)
            onShown(page, isAtRest = true)
            onShown(page.translate(1000f, 0f), isAtRest = false)
        }
        motion.begin(fromPage = false)
        assertEquals(Rect(20f, 2220f, 220f, 2320f), motion.currentBounds())
        motion.drag(1000f)
        assertEquals(Rect(10f, 1210f, 610f, 1560f), motion.currentBounds())
        motion.drag(2000f)
        assertEquals(page, motion.currentBounds())
    }
}
