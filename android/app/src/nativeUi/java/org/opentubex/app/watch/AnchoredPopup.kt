package org.opentubex.app.watch

import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.ime
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties
import org.opentubex.app.design.GrayscaleWindow
import org.opentubex.app.design.takesFocusFromField

/**
 * Floats below what it is put into, or above it where there is no room below.
 *
 * @param alignsEnd whether its end, and not its start, is that of what it belongs to
 * @param takesFocus for a menu, while a list of suggestions leaves the focus in the field
 */
@Composable
internal fun AnchoredPopup(gap: Dp, alignsEnd: Boolean, takesFocus: Boolean, onClose: () -> Unit, content: @Composable () -> Unit) {
    val density = LocalDensity.current
    // The keyboard changes where there is room.
    val position = remember(density, gap, alignsEnd, WindowInsets.ime.getBottom(density)) { BesideAnchor(with(density) { gap.roundToPx() }, alignsEnd) }
    Popup(position, onClose, PopupProperties(focusable = takesFocus && takesFocusFromField())) {
        GrayscaleWindow()
        CompositionLocalProvider(LocalDensity provides density, content = content)
    }
}

private class BesideAnchor(private val gap: Int, private val alignsEnd: Boolean) : PopupPositionProvider {
    override fun calculatePosition(anchorBounds: IntRect, windowSize: IntSize, layoutDirection: LayoutDirection, popupContentSize: IntSize): IntOffset {
        val isLeft = alignsEnd == (layoutDirection == LayoutDirection.Rtl)
        val x = if (isLeft) anchorBounds.left else anchorBounds.right - popupContentSize.width
        val below = anchorBounds.bottom + gap
        val above = anchorBounds.top - gap - popupContentSize.height
        return IntOffset(x.coerceIn(0, (windowSize.width - popupContentSize.width).coerceAtLeast(0)), if (below + popupContentSize.height <= windowSize.height || above < 0) below else above)
    }
}
