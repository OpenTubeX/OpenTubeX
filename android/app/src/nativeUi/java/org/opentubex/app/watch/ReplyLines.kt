package org.opentubex.app.watch

import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.round
import org.opentubex.app.design.Otx
import org.opentubex.app.design.focusRing
import org.opentubex.app.design.lineWidth

/** Narrow lists move replies no further in than this, as their text would get too narrow. */
private const val MAX_NARROW_DEPTH = 3
/** The width around a line that reacts to touches. */
private val LINE_TOUCH = 26.dp

/**
 * Where the parts of a thread are, as in CommentReply.css.
 *
 * @param inset from the edges of the list to the picture of a thread, and to the end of its text
 */
@Immutable
internal data class ThreadLayout(val inset: Dp, val isNarrow: Boolean) {
    val avatar = 60.dp
    val replyAvatar = if (isNarrow) 32.dp else avatar
    /** From a line to the picture of a reply on it. */
    val gap = if (isNarrow) 10.dp else 15.dp

    /** The line that the replies of a level hang on. */
    fun line(level: Int): Dp = inset + avatar / 2 + (gap + replyAvatar / 2) * ((if (isNarrow) level.coerceAtMost(MAX_NARROW_DEPTH) else level) - 1)

    /** Replies this deep have their own line below that of their parent. */
    fun isCapped(depth: Int): Boolean = isNarrow && depth >= MAX_NARROW_DEPTH
}

/** How a line turns to what hangs on it: [height] below the top of the row, to [width] beside the line. */
internal class LineEnd(val width: Dp, val height: Dp)

/**
 * The lines beside a row of a thread.
 *
 * @param row null for the thread itself
 * @param own where the line for the replies to this one starts, from the top of the row, or null for none. The replies of
 *   a capped one go on with the line that it hangs on, from where that turns to it.
 */
@Composable
internal fun Modifier.threadLines(comments: CommentsUi, layout: ThreadLayout, row: ReplyRow?, end: LineEnd?, commentId: String?, own: Dp?): Modifier {
    val colors = Otx.colors
    val line = colors.token("comment-thread-line", colors.border)
    val active = colors.text
    val width = lineWidth(1.dp)
    val corner = 12.dp * Otx.shapes.roundness
    return drawBehind {
        val drawAll = {
            val stroke = width.toPx()
            if (row != null && end != null) {
                for (level in 1 until row.depth) if (row.lines.getOrNull(level - 1) == true) drawStem(line, layout.line(level), 0f, stroke)
                val color = if (comments.activeLine == row.parentId) active else line
                if (row.lines.lastOrNull() == true) drawStem(color, layout.line(row.depth), 0f, stroke)
                drawEnd(color, layout.line(row.depth), end, corner, stroke)
            }
            if (own != null) drawStem(if (comments.activeLine == commentId) active else line, layout.ownLine(row), own.toPx(), stroke)
        }
        if (layoutDirection == LayoutDirection.Rtl) scale(-1f, 1f) { drawAll() } else drawAll()
    }
}

private fun ThreadLayout.ownLine(row: ReplyRow?): Dp = if (row == null) line(1) else line(row.depth + 1)

private fun DrawScope.drawStem(color: Color, at: Dp, from: Float, stroke: Float) {
    val x = round(at.toPx()) + stroke / 2
    drawLine(color, Offset(x, from), Offset(x, size.height), stroke)
}

private fun DrawScope.drawEnd(color: Color, at: Dp, end: LineEnd, corner: Dp, stroke: Float) {
    val x = round(at.toPx()) + stroke / 2
    val y = round(end.height.toPx()) + stroke / 2
    val radius = minOf(corner, end.width).toPx()
    val path = Path().apply {
        moveTo(x, 0f)
        lineTo(x, y - radius)
        if (radius > 0f) arcTo(Rect(Offset(x, y - radius * 2), Size(radius * 2, radius * 2)), 180f, -90f, forceMoveTo = false)
        lineTo(at.toPx() + end.width.toPx(), y)
    }
    drawPath(path, color, style = Stroke(stroke))
}

/** Touches on the line that a reply hangs on hide it, together with the others there. The buttons do the same for keys and screen readers. */
@Composable
internal fun BoxScope.ParentLine(comments: CommentsUi, layout: ThreadLayout, row: ReplyRow, end: LineEnd) {
    // A filtered list always shows the replies that match.
    if (comments.state?.filters?.resultText != null) return
    val isRtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    Box(
        Modifier.matchParentSize().pointerInput(comments, layout, row.parentId, row.lines.lastOrNull(), isRtl) {
            detectTapGestures { at ->
                val x = (if (isRtl) size.width - at.x else at.x) - layout.line(row.depth).toPx()
                val isOnEnd = at.y <= (end.height + 6.dp).toPx() && x in -6.dp.toPx()..(end.width + 6.dp).toPx()
                if (isOnEnd || (row.lines.lastOrNull() == true && abs(x) <= (LINE_TOUCH / 2).toPx())) comments.fold(row.parentId)
            }
        },
    )
}

/** Shows or hides the replies to a comment. Hiding a long thread from below brings back what it answers. */
internal fun CommentsUi.fold(commentId: String) {
    val isOpen = indexOf(commentId)?.let { this[it] }?.line?.expanded == true
    if (isOpen) folded = commentId
    run("toggleReplies", commentId)
}

/** The line below the picture of a comment, which shows or hides its replies. */
@Composable
internal fun BoxScope.OwnLine(comments: CommentsUi, layout: ThreadLayout, row: ReplyRow?, comment: Comment, line: ReplyLine, top: Dp) {
    if (!line.enabled) return
    val interactions = remember { MutableInteractionSource() }
    val isHovered by interactions.collectIsHoveredAsState()
    val isFocused by interactions.collectIsFocusedAsState()
    if (isHovered || isFocused) DisposableEffect(comment.id) {
        comments.activeLine = comment.id
        onDispose { if (comments.activeLine == comment.id) comments.activeLine = null }
    }
    Box(Modifier.matchParentSize().padding(start = layout.ownLine(row) - LINE_TOUCH / 2, top = top)) {
        Box(
            Modifier
                .width(LINE_TOUCH)
                .fillMaxHeight()
                .focusRing(interactions)
                .clickable(interactions, indication = null, role = Role.Button) { comments.run("toggleReplies", comment.id) }
                .semantics { contentDescription = line.label },
        )
    }
}
