package org.opentubex.app.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core

@Serializable
private class HoldInput(val held: Boolean)

/**
 * Tells the core while the page follows a finger. It holds back what can wait
 * until then, such as publishing refreshed feeds, which would make every list
 * draw anew. Main thread only.
 */
internal object PageGestures {
    private var holds = 0

    fun begin() {
        if (holds++ == 0) tell(true)
    }

    fun end() {
        if (--holds == 0) tell(false)
    }

    private fun tell(held: Boolean) = Core.launch("shell.holdGestures", HoldInput(held))
}

@Composable
internal fun HoldPageGestures(isActive: Boolean) {
    if (isActive) DisposableEffect(Unit) {
        PageGestures.begin()
        onDispose(PageGestures::end)
    }
}
