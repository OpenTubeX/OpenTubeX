package org.opentubex.app.player.controls

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.platform.ViewConfiguration
import androidx.compose.ui.unit.DpSize

/**
 * Lets a small control take only the touches that are on it. Compose gives it
 * those around it as well, up to 48 dp, which here belong to what surrounds it.
 */
@Composable
internal fun ExactTouchTarget(content: @Composable () -> Unit) {
    val usual = LocalViewConfiguration.current
    val exact = remember(usual) {
        object : ViewConfiguration by usual {
            override val minimumTouchTargetSize = DpSize.Zero
        }
    }
    CompositionLocalProvider(LocalViewConfiguration provides exact, content = content)
}
