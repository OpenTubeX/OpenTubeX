package org.opentubex.app.shell.keys

import android.view.KeyEvent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.first
import org.opentubex.app.design.Otx
import org.opentubex.app.design.lineWidth

/** Vimium's letters, mostly on the home row. */
internal const val HINT_LETTERS = "sadfjklewcmpgh"

/** Labels of the same length, so that none is the start of another. Neighbors differ in their first letter. */
internal fun hintLabels(count: Int, letters: String = HINT_LETTERS): List<String> {
    var length = 1
    var room = letters.length
    while (room < count) {
        length++
        room *= letters.length
    }
    return List(count) { index ->
        var rest = index
        buildString { repeat(length) { append(letters[rest % letters.length]); rest /= letters.length } }
    }
}

/** Letters at every control in view, which activate it once they are typed. */
internal object LinkHints {
    class Hint(val label: String, val node: SemanticsNode, val place: IntOffset)

    var hints: List<Hint> by mutableStateOf(emptyList())
        private set
    var typed: String by mutableStateOf("")
        private set

    val isShown get() = hints.isNotEmpty()

    fun show() {
        val targets = ShownControls.merged().filter { node ->
            val config = node.config
            (SemanticsActions.OnClick in config || SemanticsActions.SetText in config) && SemanticsProperties.Disabled !in config &&
                node.boundsInRoot.run { width >= 1f && height >= 1f }
        }
        typed = ""
        val labels = hintLabels(targets.size)
        hints = targets.mapIndexed { index, node -> Hint(labels[index], node, node.boundsInRoot.topLeft.run { IntOffset(x.toInt(), y.toInt()) }) }
    }

    fun hide() {
        hints = emptyList()
        typed = ""
    }

    /** Hints take every key until they are gone. */
    fun handle(event: KeyEvent): Boolean {
        if (event.action != KeyEvent.ACTION_DOWN || KeyEvent.isModifierKey(event.keyCode) || event.repeatCount > 0) return true
        val press = KeyPress.of(event)
        if (press?.key == "backspace") {
            typed = typed.dropLast(1)
            return true
        }
        val letter = press?.key?.takeIf { it.length == 1 && it in HINT_LETTERS && !press.ctrl && !press.alt && !press.meta }
        if (letter == null) {
            hide()
            return true
        }
        val next = typed + letter
        val hint = hints.find { it.label == next }
        if (hint != null) {
            hide()
            activate(hint.node)
        } else if (hints.none { it.label.startsWith(next) }) hide() else typed = next
        return true
    }

    private fun activate(node: SemanticsNode) {
        node.config.getOrNull(SemanticsActions.RequestFocus)?.action?.invoke()
        node.config.getOrNull(SemanticsActions.OnClick)?.action?.invoke()
    }
}

/** @param place changes when the page moves, which leaves the hints behind. It is read outside of the composition, as each step of a scroll changes it. */
@Composable
internal fun LinkHintLayer(place: () -> Any?) {
    val hints = LinkHints.hints
    if (hints.isEmpty()) return
    val current by rememberUpdatedState(place)
    LaunchedEffect(Unit) {
        try {
            snapshotFlow { current() }.drop(1).first()
        } finally {
            LinkHints.hide()
        }
    }
    val colors = Otx.colors
    val shape = RoundedCornerShape(4.dp)
    val style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 12.sp, fontWeight = FontWeight.Bold, lineHeight = 14.sp)
    Box(
        Modifier.fillMaxSize().clearAndSetSemantics {}.pointerInput(Unit) {
            awaitPointerEventScope {
                awaitPointerEvent(PointerEventPass.Initial)
                LinkHints.hide()
            }
        },
    ) {
        for (hint in hints) {
            if (!hint.label.startsWith(LinkHints.typed)) continue
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(colors.onAccent.copy(alpha = 0.5f))) { append(LinkHints.typed.uppercase()) }
                    append(hint.label.drop(LinkHints.typed.length).uppercase())
                },
                // Their places are from the left edge of the window in every language.
                Modifier.align(AbsoluteAlignment.TopLeft).absoluteOffset { hint.place }
                    .background(colors.accent, shape).border(lineWidth(1.dp), colors.onAccent, shape).padding(horizontal = 4.dp, vertical = 1.dp),
                color = colors.onAccent, style = style, maxLines = 1,
            )
        }
    }
}
