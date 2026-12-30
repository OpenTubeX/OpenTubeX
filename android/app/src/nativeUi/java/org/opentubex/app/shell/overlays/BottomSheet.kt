package org.opentubex.app.shell.overlays

import androidx.compose.animation.core.animate
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.exclude
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.dismiss
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import org.opentubex.app.core.t
import org.opentubex.app.design.BarLevel
import org.opentubex.app.design.BehindSystemBars
import org.opentubex.app.design.Elevation
import org.opentubex.app.design.FittingColumn
import org.opentubex.app.design.Otx
import org.opentubex.app.design.elevation
import org.opentubex.app.design.keyFocusArea
import org.opentubex.app.design.leaves
import org.opentubex.app.design.trapsKeyFocus
import org.opentubex.app.design.usesKeys
import org.opentubex.app.shell.HoldPageGestures
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.ui.PressSurface
import org.opentubex.app.shell.ui.ShellMotion

/**
 * A sheet that follows the finger. Dragging works anywhere, in lists once they
 * are at their top.
 */
private class SheetDrag(private val density: Density, private val scope: CoroutineScope, private val onClose: () -> Unit) : NestedScrollConnection {
    var offset by mutableFloatStateOf(0f)
        private set
    private var returning: Job? = null
    /** Scrolling back to the top and on must not close the sheet by accident. */
    private var hasScrolled = false

    fun drag(delta: Float): Float {
        returning?.cancel()
        val next = (offset + delta).coerceAtLeast(0f)
        val used = next - offset
        offset = next
        return used
    }

    fun release(velocity: Float) {
        if (offset <= 0f) return
        val closes = with(density) { offset > 80.dp.toPx() || (offset > 20.dp.toPx() && velocity > 600.dp.toPx()) }
        if (closes) onClose()
        else returning = scope.launch { animate(offset, 0f, animationSpec = ShellMotion.sheetExit()) { value, _ -> offset = value } }
    }

    override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset =
        if (offset > 0f && available.y < 0f) Offset(0f, drag(available.y)) else Offset.Zero

    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
        if (source != NestedScrollSource.UserInput) return Offset.Zero
        if (consumed.y != 0f) hasScrolled = true
        return if (available.y > 0f && !hasScrolled) Offset(0f, drag(available.y)) else Offset.Zero
    }

    override suspend fun onPreFling(available: Velocity): Velocity {
        hasScrolled = false
        if (offset <= 0f) return Velocity.Zero
        release(available.y)
        return available
    }
}

private val MAX_WIDTH = 640.dp
private const val SHEET_SCRIM = 0.48f

/** The bottom sheet of the app. Unlike in the WebView interface, wide windows keep it to a readable width. */
@Composable
internal fun BottomSheet(
    title: String?,
    isClosing: Boolean,
    onClose: () -> Unit,
    onGone: () -> Unit,
    onBack: () -> Unit = onClose,
    showsTitle: Boolean = title != null,
    titleStyle: TextStyle = Otx.type.sheetTitle,
    titleLines: Int = Int.MAX_VALUE,
    titlePadding: PaddingValues = PaddingValues(bottom = 12.dp),
    bottom: Dp = 16.dp,
    content: @Composable ColumnScope.() -> Unit,
) {
    val motion = rememberLayerMotion(isClosing, onBack, onGone)
    val density = LocalDensity.current
    val scope = rememberCoroutineScope()
    val drag = remember(density) { SheetDrag(density, scope, onClose) }
    var height by remember { mutableFloatStateOf(0f) }
    HoldPageGestures(drag.offset > 0f)
    val colors = Otx.colors
    val shape = Otx.shapes.sheet
    val beside = ((Otx.window.width - MAX_WIDTH) / 2).coerceAtLeast(0.dp)
    val shade = Color.Black.copy(alpha = if (isClosing) 0f else SHEET_SCRIM)
    // Beside the sheet of a wide window the bar is over the scrim, but its controls are in the middle.
    val isBehindBar = !isClosing && WindowInsets.navigationBars.getBottom(density) > 0
    BehindSystemBars(BarLevel.Layer, shade, if (isBehindBar) colors.card.compositeOver(shade) else shade)

    Box(Modifier.fillMaxSize()) {
        Scrim(SHEET_SCRIM, motion, enabled = !isClosing, onDismiss = onClose)
        Column(
            Modifier
                .align(Alignment.BottomCenter)
                .windowInsetsPadding(WindowInsets.statusBars)
                .padding(top = 24.dp)
                .imePadding()
                .widthIn(max = MAX_WIDTH)
                .fillMaxWidth()
                .onSizeChanged { height = it.height.toFloat() }
                .graphicsLayer { translationY = drag.offset + (1f - motion.visible) * height }
                .elevation(Elevation.Sheet, shape)
                .clip(shape)
                .background(colors.card)
                // Keys scroll to what they reach, also while the sheet still comes up, and that must not drag it down.
                .then(if (usesKeys()) Modifier else Modifier.nestedScroll(drag))
                .draggable(rememberDraggableState { drag.drag(it) }, Orientation.Vertical, enabled = !isClosing, onDragStopped = { drag.release(it) })
                .semantics {
                    paneTitle = title.orEmpty()
                    dismiss { onClose(); true }
                }
                .leaves(isClosing)
                // Only as far as the sheet reaches below a camera or bar at the side of the window.
                .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal).exclude(WindowInsets(left = beside, right = beside)))
                .trapsKeyFocus(),
        ) {
            Handle(onClose)
            FittingColumn(
                Modifier
                    .weight(1f, fill = false)
                    .keyFocusArea(Unit)
                    .windowInsetsPadding(WindowInsets.navigationBars)
                    .padding(bottom = bottom + LocalShellLayout.current.tvMargin.calculateBottomPadding()),
            ) {
                if (showsTitle && title != null) {
                    Text(title, Modifier.padding(horizontal = 24.dp).padding(titlePadding).semantics { heading() }, style = titleStyle, maxLines = titleLines, overflow = TextOverflow.Ellipsis)
                }
                content()
            }
        }
    }
}

/** Shows that the sheet can be dragged. It also closes it, for TalkBack and keyboards. */
@Composable
private fun Handle(onClose: () -> Unit) {
    val label = t("Close")
    Box(Modifier.fillMaxWidth().height(40.dp), contentAlignment = Alignment.Center) {
        PressSurface(onClick = onClose, role = Role.Button, radius = 20.dp, modifier = Modifier.size(64.dp, 40.dp).semantics { contentDescription = label }) {
            Box(Modifier.size(32.dp, 4.dp).clip(RoundedCornerShape(2.dp)).background(Otx.colors.textSecondary))
        }
    }
}
