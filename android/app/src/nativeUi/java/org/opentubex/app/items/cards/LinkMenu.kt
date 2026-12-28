package org.opentubex.app.items.cards

import androidx.compose.foundation.Indication
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import org.opentubex.app.core.t
import org.opentubex.app.design.focusRing
import org.opentubex.app.design.press
import org.opentubex.app.design.rememberHaptics
import org.opentubex.app.items.LinkTarget
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.shell.ui.lightHaptic

/**
 * Holding a link in a text opens its menu, where holding other text selects it.
 *
 * @param layout of the text as it was drawn last
 * @param target what a link leads to by its tag and the text it shows, null for one without a menu
 */
@Composable
internal fun Modifier.linkMenu(layout: () -> TextLayoutResult?, target: (tag: String, text: String) -> LinkTarget?): Modifier {
    val actions = rememberItemActions()
    val view = LocalView.current
    val targetOf by rememberUpdatedState(target)
    return pointerInput(actions) {
        awaitEachGesture {
            // Before the link and the selection see the touch.
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            val link = layout()?.linkAt(down.position, viewConfiguration.minimumTouchTargetSize.toSize())?.let { (tag, text) -> targetOf(tag, text) } ?: return@awaitEachGesture
            val moved = withTimeoutOrNull(viewConfiguration.longPressTimeoutMillis) {
                while (true) {
                    val change = awaitPointerEvent(PointerEventPass.Initial).changes.find { it.id == down.id }
                    if (change == null || !change.pressed || (change.position - down.position).getDistance() > viewConfiguration.touchSlop) break
                }
            }
            if (moved != null) return@awaitEachGesture
            view.lightHaptic()
            actions.openLinkMenu(link)
            do {
                val event = awaitPointerEvent(PointerEventPass.Initial)
                event.changes.forEach { it.consume() }
            } while (event.changes.any { it.pressed })
        }
    }
}

/** A text with links that have a menu, see [linkMenu]. Their tags are what they lead to, unless [target] says more. */
@Composable
internal fun LinkedText(
    text: AnnotatedString,
    style: TextStyle,
    modifier: Modifier = Modifier,
    color: Color = Color.Unspecified,
    maxLines: Int = Int.MAX_VALUE,
    inlineContent: Map<String, InlineTextContent> = emptyMap(),
    target: (tag: String, text: String) -> LinkTarget? = { url, label -> LinkTarget(url, label) },
) {
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    Text(text, modifier.linkMenu({ layout }, target), color, maxLines = maxLines, overflow = TextOverflow.Ellipsis, inlineContent = inlineContent, style = style, onTextLayout = { layout = it })
}

/**
 * What a control does that is a link as a whole: a click opens it, and holding it opens its [onMenu].
 *
 * @param onMenu null for a control that only sometimes is a link
 */
@Composable
internal fun Modifier.clickableLink(
    interactions: MutableInteractionSource? = null,
    onMenu: (() -> Unit)?,
    indication: Indication? = if (interactions == null) LocalIndication.current else null,
    onClick: () -> Unit,
): Modifier {
    val haptics = rememberHaptics()
    return combinedClickable(
        interactions, indication, role = Role.Button,
        onLongClickLabel = onMenu?.let { t("Video.More Options") }, onLongClick = onMenu?.let { { haptics.tap(); it() } }, hapticFeedbackEnabled = false, onClick = onClick,
    )
}

/** A control that opens a page of the app, whose menu holding it opens. */
@Composable
internal fun Modifier.clickableLink(link: LinkTarget, interactions: MutableInteractionSource? = null, onClick: (() -> Unit)? = null): Modifier {
    val actions = rememberItemActions()
    return clickableLink(interactions, { actions.openLinkMenu(link) }, onClick = onClick ?: { actions.openLink(link) })
}

/** Like [press], for a name or heading that is a link. */
@Composable
internal fun Modifier.pressLink(link: LinkTarget, onClick: (() -> Unit)? = null): Modifier {
    val interactions = remember { MutableInteractionSource() }
    return focusRing(interactions, outset = 4.dp).clickableLink(link, interactions, onClick)
}

private fun TextLayoutResult.linkAt(position: Offset, touchTarget: Size): Pair<String, String>? {
    val range = linkOn(position) ?: linkNear(position, touchTarget) ?: return null
    val tag = when (val link = range.item) {
        is LinkAnnotation.Clickable -> link.tag
        is LinkAnnotation.Url -> link.url
        else -> return null
    }
    return tag to layoutInput.text.text.substring(range.start, range.end)
}

private fun TextLayoutResult.linkOn(position: Offset): AnnotatedString.Range<LinkAnnotation>? {
    if (position.y > getLineBottom(lineCount - 1)) return null
    val line = getLineForVerticalPosition(position.y)
    if (position.x < getLineLeft(line) || position.x > getLineRight(line)) return null
    val offset = getOffsetForPosition(position)
    return layoutInput.text.getLinkAnnotations(offset, offset).firstOrNull()
}

/**
 * Compose gives small links the touches around them too, and to those of a few lines also the ones beside their first and
 * last words, so one of those would open the link when the finger lifts.
 */
private fun TextLayoutResult.linkNear(position: Offset, touchTarget: Size): AnnotatedString.Range<LinkAnnotation>? =
    layoutInput.text.getLinkAnnotations(0, layoutInput.text.length)
        .map { range -> range to getPathForRange(range.start, range.end).getBounds() }
        .filter { (_, bounds) ->
            if (bounds.width >= touchTarget.width && bounds.height >= touchTarget.height) return@filter false
            val aside = ((touchTarget.width - bounds.width) / 2).coerceAtLeast(0f)
            val above = ((touchTarget.height - bounds.height) / 2).coerceAtLeast(0f)
            position in Rect(bounds.left - aside, bounds.top - above, bounds.right + aside, bounds.bottom + above)
        }
        .minByOrNull { (_, bounds) -> (position - Offset(position.x.coerceIn(bounds.left, bounds.right), position.y.coerceIn(bounds.top, bounds.bottom))).getDistanceSquared() }
        ?.first
