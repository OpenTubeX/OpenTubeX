package org.opentubex.app.design

import androidx.compose.runtime.Immutable
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** The size of the window as the interface scale setting makes it, which the breakpoints of the layout use. */
@Immutable
class OtxWindow(
    val width: Dp,
    val height: Dp,
    /** The least size of anything that is tapped. The interface scale never makes it smaller than 48 physical dp. */
    val touchTarget: Dp = 48.dp,
    private val layoutMode: String = "auto",
    /** What the navigation beside a page and the page's own margins leave of the width. */
    val pageWidth: Dp = width,
) {
    fun withPage(width: Dp) = OtxWindow(this.width, height, touchTarget, layoutMode, width)

    /** Pages fill the width, with the navigation at the bottom. */
    val isNarrow get() = width <= 680.dp
    /** Of a phone on its side, which has no room below or above a video. */
    val isLowLandscape get() = height <= 600.dp && width > height
    /** Dialogs fill the window, and lists of options open as dialogs. */
    val isPhone get() = width <= 600.dp || height <= 600.dp
    /** Tabs and navigation take the place they have on tablets. */
    val isTablet get() = layoutMode == "tablet" || (layoutMode != "phone" && width >= 768.dp)
}
