package org.opentubex.app.browse

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.scrollable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.node.Ref
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.hyphenated
import org.opentubex.app.design.OtxWindow
import org.opentubex.app.design.blursBackdrop
import org.opentubex.app.design.cardBackground
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.recordsBackdrop
import org.opentubex.app.design.rememberBackdrop
import org.opentubex.app.items.ItemGridScope
import org.opentubex.app.items.ItemScroll
import org.opentubex.app.items.LocalCoveredTop
import org.opentubex.app.items.hasModifier
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.keys.abovePanel
import org.opentubex.app.shell.keys.coversPageStart
import org.opentubex.app.shell.pages.LocalPagePadding

/** The space above the title of a page. */
internal val TITLE_OFFSET = 11.dp
/** Scrolling this far down hides a header, and that far up again brings it back. */
private val HIDE_AFTER = 8.dp
private val REVEAL_AFTER = 64.dp
private const val HIDE_MS = 220
private val HIDE_EASING = CubicBezierEasing(0.4f, 0f, 1f, 1f)
private const val REVEAL_MS = 300
private val REVEAL_EASING = CubicBezierEasing(0.2f, 0f, 0f, 1f)

/** Phones in either orientation, where a header takes much of the height. It then keeps to few lines, and leaves while scrolling. */
internal val OtxWindow.isLow get() = isNarrow || isLowLandscape

/** The name of a page beside its icon, and the page's own buttons at the end. */
@Composable
internal fun PageTitle(title: String, icon: String, modifier: Modifier = Modifier, actions: @Composable RowScope.() -> Unit = {}) =
    Row(modifier.fillMaxWidth().heightIn(min = 48.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        FtIcon(icon, null, Modifier.size(28.8.dp), Otx.colors.primary)
        Text(title, Modifier.weight(1f).padding(start = 3.dp).semantics { heading() }, maxLines = 2, overflow = TextOverflow.Ellipsis, style = Otx.type.pageTitle.hyphenated())
        actions()
    }

/** Takes only the room that a round button of this [size] shows, as the area that reacts to touch is larger. */
@Composable
internal fun Tight(size: Dp, modifier: Modifier = Modifier, content: @Composable () -> Unit) =
    Box(modifier.size(size).wrapContentSize(unbounded = true)) { content() }

/** Lets something in a list reach the edges of its card, over the list's padding at both sides. */
@Composable
internal fun Modifier.fullBleed(side: Dp = 16.dp * Otx.density): Modifier = layout { measurable, constraints ->
    val extra = side.roundToPx()
    val placeable = measurable.measure(constraints.copy(minWidth = constraints.maxWidth + 2 * extra, maxWidth = constraints.maxWidth + 2 * extra))
    layout(constraints.maxWidth, placeable.height) { placeable.place(-extra, 0) }
}

/** Less than this below a header leaves no room for a card, so keys that go to one send the header away. */
private val LEAST_ROOM = 96.dp

/** The list does not move the header, so scrolling to what has the focus in there would only end with the list. */
@Stable
private class HeaderFocus : BringIntoViewSpec {
    var isInside by mutableStateOf(false)
    /** Where what has the focus is in the header, which can reach behind the mini player of a low window. */
    private var start by mutableFloatStateOf(0f)
    private var end by mutableFloatStateOf(0f)

    override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float): Float {
        start = offset
        end = offset + size
        return 0f
    }

    /** How far the header has to move up to show it above [bottom]. */
    fun lift(bottom: Float) = if (isInside) minOf(end - bottom, start).coerceAtLeast(0f) else 0f
}

/** Decides from what scrolls whether a header shows, like createMobileNavigationScroll in the shared code. */
@Stable
private class HeaderVisibility(private val hideAfter: Float, private val revealAfter: Float) : NestedScrollConnection {
    var isHidden by mutableStateOf(false)
        private set
    private var travelled = 0f

    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
        val down = -consumed.y
        travelled = (travelled + if (isHidden) -down else down).coerceAtLeast(0f)
        if (travelled >= if (isHidden) revealAfter else hideAfter) {
            isHidden = !isHidden
            travelled = 0f
        }
        return Offset.Zero
    }

    fun show() {
        isHidden = false
        travelled = 0f
    }
}

/**
 * A page whose header stays above its list. On phones the header leaves while the
 * list scrolls down. Scrolling up brings back only its part from the tabs on,
 * and the rest once the list is at its top.
 *
 * @param scroll of the list that shows. Another one shows the header again.
 * @param hides whether the header leaves at all
 * @param isPinned otherwise the header simply is the first thing in the list
 * @param hasLine separates the header from the list
 * @param header gets the modifier for the part that comes back first
 * @param content gets what its list has to start with, which leaves the space of the header free
 */
@Composable
internal fun HeaderPage(
    scroll: ItemScroll,
    header: @Composable (anchor: Modifier) -> Unit,
    hides: Boolean = Otx.window.isLow,
    isPinned: Boolean = true,
    hasLine: Boolean = true,
    content: @Composable (start: ItemGridScope.() -> Unit) -> Unit,
) {
    // A remote moves the focus out of a header only when that is part of the list.
    if (!isPinned || LocalShellLayout.current.isTv) return content { item("header") { Column(Modifier.fullBleed().abovePanel()) { header(Modifier) } } }

    val density = LocalDensity.current
    val visibility = remember(density) { with(density) { HeaderVisibility(HIDE_AFTER.toPx(), REVEAL_AFTER.toPx()) } }
    LaunchedEffect(scroll) { visibility.show() }
    var height by remember { mutableIntStateOf(0) }
    /** The height of the rows above the part that comes back first. */
    var collapse by remember { mutableIntStateOf(0) }
    val frame = remember { Ref<LayoutCoordinates>() }
    val list = remember { FocusRequester() }
    val focus = LocalFocusManager.current
    val keptSpace = with(density) { 8.dp.toPx() }
    /** How far the list has scrolled below the header, up to its height. Changes with each frame, so only drawing reads it. */
    fun position() = scroll.grid.let { if (it.firstVisibleItemIndex > 0) height else it.firstVisibleItemScrollOffset.coerceAtMost(height) }

    /** Where the list goes on behind the bars at the bottom. */
    var pageHeight by remember { mutableIntStateOf(Int.MAX_VALUE) }
    val padding by rememberUpdatedState(with(density) { LocalPagePadding.current.calculateBottomPadding().toPx() })
    fun bottom() = pageHeight - padding
    val leastRoom = with(density) { LEAST_ROOM.toPx() }
    /** Together with the header, a card would have no room to show in. */
    fun isCramped() = hides && bottom() - height < leastRoom
    var isInList by remember { mutableStateOf(false) }

    val isAway by remember(scroll, visibility, hides, leastRoom) { derivedStateOf { hides && (visibility.isHidden || isInList && isCramped()) && position() >= height } }
    val away = animateFloatAsState(
        if (isAway) 1f else 0f,
        if (Otx.reducedMotion) tween(0) else if (isAway) tween(HIDE_MS, easing = HIDE_EASING) else tween(REVEAL_MS, easing = REVEAL_EASING),
        label = "header",
    )
    val covered = remember(scroll, hides, leastRoom) {
        {
            if (isCramped()) -keptSpace
            else (height - if (hides) position().coerceAtMost(collapse) else 0).toFloat()
        }
    }
    val headerFocus = remember { HeaderFocus() }
    val liftTarget by remember(scroll, hides) { derivedStateOf { headerFocus.lift(bottom() - keptSpace + if (hides) position().coerceAtMost(collapse) else 0) } }
    val lift = animateFloatAsState(liftTarget, if (Otx.reducedMotion) tween(0) else tween(REVEAL_MS, easing = REVEAL_EASING), label = "lift")
    val corner = 12.dp * Otx.shapes.roundness
    val shape = if (Otx.window.isNarrow) RectangleShape else RoundedCornerShape(topStart = corner, topEnd = corner)
    val blur = Otx.colors.blurs.card
    val backdrop = rememberBackdrop(blur)
    SubcomposeLayout(Modifier.fillMaxSize().onSizeChanged { pageHeight = it.height }.clipToBounds().nestedScroll(visibility)) { constraints ->
        val bar = subcompose("header") {
            Column(
                Modifier
                    .coversPageStart()
                    .abovePanel()
                    .fillMaxWidth()
                    .graphicsLayer {
                        val stuck = if (hides) -position().coerceAtMost(collapse).toFloat() else 0f
                        translationY = stuck - lift.value + (-size.height - 2.dp.toPx() - stuck) * away.value
                    }
                    // Inside of the layer, as its shift depends on what is measured from here.
                    .onPlaced { frame.value = it }
                    .blursBackdrop(backdrop, blur, shape)
                    .cardBackground(shape)
                    // The list below cannot take a drag that starts on the header.
                    .scrollable(scroll.grid, Orientation.Vertical, null, reverseDirection = true, bringIntoViewSpec = headerFocus)
                    .onFocusChanged {
                        headerFocus.isInside = it.hasFocus
                        if (it.hasFocus) visibility.show()
                    }
                    // The list lies behind the header, not below it, so the search for the next control would miss it.
                    // It only leaves the header at all where it finds something else further down.
                    .onKeyEvent { event ->
                        event.key == Key.DirectionDown && event.type == KeyEventType.KeyDown && !event.hasModifier &&
                            (focus.moveFocus(FocusDirection.Down) || list.requestFocus(FocusDirection.Down))
                    }
                    .focusProperties { onExit = { if (requestedFocusDirection == FocusDirection.Down) list.requestFocus(FocusDirection.Down) } }
                    .focusGroup(),
            ) {
                header(Modifier.onPlaced { part -> frame.value?.let { collapse = (it.localPositionOf(part).y - keptSpace).roundToInt().coerceAtLeast(0) } })
                if (hasLine) Spacer(Modifier.fillMaxWidth().height(lineWidth()).background(Otx.colors.token("primary-shadow-color", Otx.colors.divider)))
            }
        }.map { it.measure(constraints.copy(minHeight = 0)) }
        height = bar.maxOfOrNull { it.height } ?: 0
        val space = height.toDp()
        val page = subcompose("content") {
            Box(Modifier.fillMaxSize().recordsBackdrop(backdrop).onFocusChanged { isInList = it.hasFocus }.focusRequester(list).focusGroup()) { CompositionLocalProvider(LocalCoveredTop provides covered) { content { item("header-space") { Spacer(Modifier.height(space + 4.dp)) } } } }
        }.map { it.measure(constraints) }
        layout(constraints.maxWidth, constraints.maxHeight) {
            page.forEach { it.place(0, 0) }
            bar.forEach { it.place(0, 0) }
        }
    }
}
