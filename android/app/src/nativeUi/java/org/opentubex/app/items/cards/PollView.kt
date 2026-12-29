package org.opentubex.app.items.cards

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.focusRing
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.tabular
import org.opentubex.app.design.userText
import org.opentubex.app.model.Poll
import org.opentubex.app.model.PollChoice

private val CORRECT = Color(0xFF78DA71)

/** The choices of a poll with their share of the votes, or of a quiz with its answer once that may show. */
@Composable
internal fun PollView(poll: Poll, isEnabled: Boolean, onVote: (Int) -> Unit) {
    var reveals by rememberSaveable { mutableStateOf(false) }
    val answered = poll.vote
    val showsAnswers = poll.quiz && (answered != null || reveals)
    Column(Modifier.padding(bottom = 10.dp)) {
        Text(poll.votes, Modifier.padding(bottom = 6.dp), style = Otx.type.plainSmall.copy(fontWeight = FontWeight.SemiBold).tabular())
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            poll.choices.forEachIndexed { index, choice ->
                Choice(
                    choice,
                    isVote = answered == index,
                    isCorrect = showsAnswers && choice.correct == true,
                    isWrong = poll.quiz && answered == index && choice.correct == false,
                    onClick = if (poll.canVote && isEnabled) ({ onVote(index) }) else null,
                )
            }
            if (poll.quiz && answered == null) Reveal(reveals) { reveals = !reveals }
        }
        if (showsAnswers) Result(poll, answered)
    }
}

@Composable
private fun Choice(choice: PollChoice, isVote: Boolean, isCorrect: Boolean, isWrong: Boolean, onClick: (() -> Unit)?) {
    val colors = Otx.colors
    val interactions = remember { MutableInteractionSource() }
    val mark = when {
        isCorrect -> CORRECT
        isWrong -> colors.destructive
        else -> colors.primary
    }
    val share = choice.share
    val fill = if (isVote) colors.primary.copy(alpha = 0.25f) else colors.text.copy(alpha = 0.1f)
    val shape = Otx.shapes.medium
    Row(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.text.copy(alpha = 0.06f).compositeOver(colors.cardInset))
            .drawBehind {
                if (share == null) return@drawBehind
                val width = size.width * share.coerceIn(0f, 1f)
                drawRect(fill, Offset(if (layoutDirection == LayoutDirection.Rtl) size.width - width else 0f, 0f), Size(width, size.height))
            }
            .then(if (isCorrect || isWrong) Modifier.border(lineWidth(2.dp), mark, shape) else if (isVote && onClick != null) Modifier.border(lineWidth(1.dp), mark, shape) else Modifier)
            .focusRing(interactions, 12.dp * Otx.shapes.roundness)
            .then(if (onClick == null) Modifier else Modifier.clickable(interactions, indication = null, role = Role.RadioButton, onClick = onClick))
            .semantics(mergeDescendants = true) { selected = isVote }
            .padding(horizontal = 10.dp, vertical = 6.dp),
        Arrangement.spacedBy(10.dp),
        Alignment.CenterVertically,
    ) {
        val ring = colors.text
        Canvas(Modifier.size(14.dp)) {
            drawCircle(ring, size.minDimension / 2 - 1.dp.toPx(), style = Stroke(2.dp.toPx()))
            if (isVote || isCorrect) drawCircle(mark, 3.dp.toPx())
        }
        choice.image?.let { ItemImage(it, Modifier.size(125.dp).clip(Otx.shapes.small), fallbackIcon = "file-image", fallbackSize = 48.dp) }
        Text(choice.text, Modifier.weight(1f), style = Otx.type.plain.userText())
        choice.shareText?.let { Text(it, style = Otx.type.plain.copy(fontWeight = FontWeight.SemiBold).tabular()) }
    }
}

@Composable
private fun Reveal(reveals: Boolean, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    Row(
        Modifier
            .fillMaxWidth()
            .clip(Otx.shapes.medium)
            .background(colors.text.copy(alpha = 0.06f).compositeOver(colors.cardInset))
            .focusRing(interactions, 12.dp * Otx.shapes.roundness)
            .clickable(interactions, indication = null, role = Role.Button, onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 6.dp),
        Arrangement.spacedBy(5.dp, Alignment.CenterHorizontally),
        Alignment.CenterVertically,
    ) {
        val style = Otx.type.plain.copy(fontWeight = FontWeight.Medium)
        FtIcon(if (reveals) "eye-slash" else "eye", null, Modifier.size(iconSizeFor(style.fontSize)))
        Text(if (reveals) t("Channel.Posts.Hide Answers") else t("Channel.Posts.Reveal Answers"), style = style)
    }
}

/** Whether the answer was right, and why. TalkBack reads it when it appears. */
@Composable
private fun Result(poll: Poll, answered: Int?) {
    val answer = answered?.let(poll.choices::getOrNull)
    // The answer's own, or that of the right one while the answers are only shown.
    val explanation = (answer ?: poll.choices.firstOrNull { it.correct == true })?.explanation
    if (answer == null && explanation == null) return
    Column(Modifier.padding(top = 10.dp).semantics { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(6.dp)) {
        if (answer != null) {
            val isRight = answer.correct == true
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                FtIcon(if (isRight) "check" else "xmark", null, Modifier.size(20.dp), if (isRight) CORRECT else Otx.colors.destructive)
                Text(if (isRight) t("Channel.Posts.Correct") else t("Channel.Posts.Incorrect"), style = Otx.type.rowTitle)
            }
        }
        if (explanation != null) Text(explanation, style = Otx.type.body.userText())
    }
}
