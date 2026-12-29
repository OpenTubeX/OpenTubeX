package org.opentubex.app.settings

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.keyframes
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import org.opentubex.app.design.Otx
import org.opentubex.app.design.usesKeys
import org.opentubex.app.shell.keys.ShownControls

/**
 * What to point out on a page after opening it. Each request blinks once.
 *
 * @param key of an item of the page, or [WHOLE_PAGE] or [PAGE_TAB]
 * @param label the name that a search found, as several things can belong to one key
 */
@Immutable
internal class Highlight(val key: String, val label: String? = null)

/** The page itself, whose title a search found. */
internal const val WHOLE_PAGE = "whole page"
/** The open tab of a page that has some of its own. */
internal const val PAGE_TAB = "page tab"

/** What there is to point out on the page around, which it does with [highlight] and [RevealHighlight]. */
internal val LocalHighlight = compositionLocalOf<Highlight?> { null }

@Composable
internal fun isHighlighted(key: String): Boolean = LocalHighlight.current?.key == key

/** What the key of a section's title starts with. */
internal const val SECTION = "section "

/** A button that resets or syncs a setting, which is not its control. */
internal val SettingMark = SemanticsPropertyKey<Unit>("SettingMark")

/** What the outline is around, for [focusHighlighted]. */
private val Highlighted = SemanticsPropertyKey<Unit>("Highlighted")

/**
 * Scrolls to what a search leads to, gives its control the focus of keys and
 * remotes, and ends the request once it has blinked.
 *
 * @param item its key in the [list], or null while the page does not have it yet
 */
@Composable
internal fun RevealHighlight(list: LazyListState? = null, item: Any? = LocalHighlight.current?.key) {
    val highlight = LocalHighlight.current ?: return
    val place = LocalSettingsScope.current.place
    val usesKeys by rememberUpdatedState(usesKeys())
    LaunchedEffect(highlight, item) {
        if (item == null) return@LaunchedEffect
        if (list != null) {
            var attempts = if (usesKeys) REVEAL_ATTEMPTS else 1
            while (attempts-- > 0 && !list.isRevealed(item)) Unit
        }
        // A tap leads no further, as a text field would open the keyboard. A page starts at its first control by itself.
        if (usesKeys && highlight.key != WHOLE_PAGE) launch { focusHighlighted(highlight) }
        delay(HIGHLIGHT_MS.toLong())
        place.clearHighlight(highlight)
    }
}

/** The first control of a page that opens takes the focus of keys, and scrolls to itself. */
private const val REVEAL_ATTEMPTS = 3

/** False when something else scrolled meanwhile, such as the user. */
private suspend fun LazyListState.isRevealed(key: Any): Boolean = try {
    reveal(key)
    true
} catch (interrupted: CancellationException) {
    currentCoroutineContext().ensureActive()
    false
}

/** Its control may still have to load. */
private const val FOCUS_ATTEMPTS = 10
private const val FOCUS_INTERVAL_MS = 100L

private suspend fun focusHighlighted(highlight: Highlight) {
    repeat(FOCUS_ATTEMPTS) {
        withFrameNanos {}
        val control = ShownControls.merged().find { Highlighted in it.config }?.control(highlight)
        if (control?.config?.getOrNull(SemanticsActions.RequestFocus)?.action?.invoke() == true) return
        delay(FOCUS_INTERVAL_MS)
    }
}

/**
 * The control of a row, or else its first button, such as the one of its help. A row that is off has none. The title of a
 * section leads to the first control below it.
 */
private fun SemanticsNode.control(highlight: Highlight): SemanticsNode? {
    if (highlight.key.startsWith(SECTION)) {
        return parent?.parts().orEmpty().filter { it.canFocus && it.boundsInRoot.top >= boundsInRoot.bottom }.minByOrNull { it.boundsInRoot.top }
    }
    val own = parts().filter { it.canFocus }
    val fields = own.filter { it.isField }
    return fields.find { highlight.label != null && highlight.label in it.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty() }
        ?: fields.find { it.config.getOrNull(SemanticsProperties.Selected) == true } ?: fields.firstOrNull() ?: own.firstOrNull()
}

private val SemanticsNode.canFocus: Boolean get() = SemanticsActions.RequestFocus in config && SettingMark !in config

private fun SemanticsNode.parts(): Sequence<SemanticsNode> = sequenceOf(this) + children.asSequence().flatMap { it.parts() }

private val SemanticsNode.isField: Boolean
    get() = SemanticsActions.SetText in config || SemanticsActions.SetProgress in config || SemanticsProperties.ToggleableState in config ||
        config.getOrNull(SemanticsProperties.Role).let { it == Role.DropdownList || it == Role.RadioButton }

/** Scrolls to the item with this [key], and puts it in the middle, where nothing covers it. */
internal suspend fun LazyListState.reveal(key: Any) {
    val startIndex = firstVisibleItemIndex
    val startOffset = firstVisibleItemScrollOffset
    // Also waits until the list has a size.
    scrollToItem(startIndex, startOffset)
    fun find() = layoutInfo.visibleItemsInfo.find { it.key == key }
    // A list only knows the items that it shows, so this passes it once. Nothing of that gets drawn.
    if (find() == null) scrollToItem(0)
    while (find() == null) {
        if (!canScrollForward) return scrollToItem(startIndex, startOffset)
        scrollToItem(maxOf(layoutInfo.visibleItemsInfo.last().index, firstVisibleItemIndex + 1))
    }
    val item = find()!!
    val above = (layoutInfo.viewportSize.height - item.size) / 2
    scrollToItem(startIndex, startOffset)
    animateScrollToItem(item.index, -above.coerceAtLeast(0))
}

private const val HIGHLIGHT_MS = 2200
private val BLINK_EASING = CubicBezierEasing(0.42f, 0f, 0.58f, 1f)

/**
 * The outline that blinks around what a search leads to.
 *
 * @param gap to the content inside of it. A negative one draws the outline over the content's edge, where something clips around it.
 */
@Composable
internal fun Modifier.highlight(isOn: Boolean, gap: Dp = 4.dp, radius: Dp = 4.dp): Modifier {
    if (!isOn) return this
    // Without motion, the outline stays until the request ends.
    val rests = Otx.reducedMotion
    val strength = remember { Animatable(if (rests) 1f else 0f) }
    LaunchedEffect(Unit) {
        if (!rests) strength.animateTo(
            0f,
            keyframes {
                durationMillis = HIGHLIGHT_MS
                for ((share, value) in listOf(0f to 0f, 0.1f to 1f, 0.3f to 1f, 0.4f to 0f, 0.5f to 1f, 0.7f to 1f, 0.8f to 0f)) value atFraction share using BLINK_EASING
            },
        )
    }
    val color = Otx.colors.primary
    val corner = radius * Otx.shapes.roundness
    return semantics { this[Highlighted] = Unit }.drawWithContent {
        drawContent()
        val line = 2.dp.toPx()
        val out = gap.toPx() + line / 2
        drawRoundRect(
            color.copy(alpha = strength.value), Offset(-out, -out), Size(size.width + out * 2, size.height + out * 2),
            CornerRadius((corner.toPx() + out).coerceAtLeast(0f)), Stroke(line),
        )
    }
}
