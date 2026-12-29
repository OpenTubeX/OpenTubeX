package org.opentubex.app.shell

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.rememberSetting

/**
 * Which parts of the shell show, by the window's size at the interface scale.
 * Three separate widths decide it, as in src/renderer/App.vue.
 */
@Immutable
data class ShellLayout(
    val width: Dp,
    val height: Dp,
    /** For TVs and remotes: a rail and no header or tabs. */
    val isTv: Boolean = false,
    /** Tabs show in a strip above the header instead of an organizer. */
    val isTablet: Boolean = false,
    /** What TVs may cut off at the edges of the window. */
    val tvMargin: PaddingValues = PaddingValues(),
) {
    /** The navigation is at the bottom, and beside the page in wider windows. */
    val hasBottomBar get() = !isTv && width <= 680.dp
    /** Panels and lists of choices cover the window. */
    val isPhone get() = width <= 600.dp || height <= 600.dp
    /** The header and the rail are translucent while the light of a video fills the window, see `appExpandedAmbientMode` in App.css. */
    val letsGlowThrough get() = isTablet && width > 680.dp
}

val LocalShellLayout = staticCompositionLocalOf { ShellLayout(412.dp, 915.dp) }

@Composable
internal fun rememberShellLayout(): ShellLayout {
    val size = LocalWindowInfo.current.containerSize
    val density = LocalDensity.current
    val tv by rememberSetting("tvLayout", false)
    val mode by rememberSetting("capacitorLayoutMode", "auto")
    val hasMargin by rememberSetting("tvScreenMargin", true)
    return remember(size, density, tv, mode, hasMargin) {
        with(density) {
            val width = size.width.toDp()
            val height = size.height.toDp()
            ShellLayout(width, height, tv, !tv && (mode == "tablet" || (mode != "phone" && width >= 768.dp)), if (tv && hasMargin) PaddingValues(width * 0.05f, height * 0.05f) else PaddingValues())
        }
    }
}
