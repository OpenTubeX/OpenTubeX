package org.opentubex.app.shell.overlays

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.design.BarLevel
import org.opentubex.app.design.BehindSystemBars
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.Elevation
import org.opentubex.app.design.FittingColumn
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtButtonGroup
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.Tone
import org.opentubex.app.design.elevation
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.keyFocusArea
import org.opentubex.app.design.leaves
import org.opentubex.app.design.raisedCardBackground
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.PromptButton

/** A question in the middle of the window. A tap outside and Back close it without an answer. */
@Composable
internal fun Prompt(layer: PromptLayer, onGone: () -> Unit) {
    val firstButton = remember { FocusRequester() }
    val inputMode = LocalInputModeManager.current
    PromptCard(layer.title, layer.isClosing, { layer.answer(null) }, onGone, Alignment.Center) {
        LaunchedEffect(Unit) {
            // Keyboards and remotes start at the first answer.
            if (inputMode.inputMode == InputMode.Keyboard && layer.buttons.isNotEmpty()) runCatching { firstButton.requestFocus() }
        }
        Column(Modifier.padding(horizontal = promptInset), horizontalAlignment = Alignment.CenterHorizontally) {
            PromptTitle(layer.title, shrinks = false)
            if (!layer.message.isNullOrEmpty()) Text(layer.message, Modifier.padding(bottom = 16.dp), style = Otx.type.plain, textAlign = TextAlign.Center)
            layer.content?.let { content -> Column(Modifier.fillMaxWidth().padding(bottom = 16.dp), content = content) }
            if (layer.buttons.isNotEmpty()) PromptButtons(layer.buttons, firstButton, layer::answer)
        }
    }
}

/**
 * The title of a card in the middle of the window, with the space around it.
 *
 * @param shrinks whether it leaves more of a phone on its side to what is below it
 * @param isSmall whether it does so in portrait too
 * @param icon stands before the title, which then is at the start instead of in the middle
 */
@Composable
internal fun PromptTitle(title: String, modifier: Modifier = Modifier, top: Dp = 20.dp, shrinks: Boolean = true, isSmall: Boolean = false, icon: String? = null) {
    val style = Otx.type.dialogTitle
    val shrunk = isSmall || (shrinks && Otx.window.isLowLandscape)
    Row(if (shrunk) modifier.padding(bottom = 8.dp) else modifier.padding(top = top, bottom = 20.dp), Arrangement.spacedBy(12.dp, if (icon == null) Alignment.CenterHorizontally else Alignment.Start), Alignment.CenterVertically) {
        if (icon != null) FtIcon(icon, null, Modifier.size(iconSizeFor(style.fontSize)), Otx.colors.primary)
        Text(
            title, Modifier.weight(1f, fill = false).semantics { heading() },
            style = if (shrunk) style.copy(fontSize = 20.sp, lineHeight = 25.7.sp) else style.copy(lineHeight = 30.9.sp, lineBreak = LineBreak.Heading), textAlign = if (icon == null) TextAlign.Center else TextAlign.Start,
        )
    }
}

/** Above the buttons of such a card, which leave more of a phone on its side to what is above them. */
internal val promptButtonGap: Dp @Composable get() = if (Otx.window.isLowLandscape) 8.dp else 12.dp

/** How far what is in such a card stays away from its sides. */
internal val promptInset: Dp @Composable get() = if (LocalShellLayout.current.isPhone) 12.dp else 16.dp

/** Something to fill in or choose from, in the card of a [Prompt]. Lists in it take a weight, see [FittingColumn]. */
@Composable
internal fun PromptSheet(layer: SheetLayer, place: PromptPlace, onGone: () -> Unit) =
    PromptCard(layer.title.orEmpty(), layer.isClosing, layer::close, onGone, if (place.atTop) Alignment.TopCenter else Alignment.Center, place.width, fills = !place.fitsContent) {
        if (layer.title != null) PromptTitle(layer.title, (if (place.fitsContent) Modifier else Modifier.fillMaxWidth()).padding(horizontal = promptInset), if (place.atTop) 10.dp else 20.dp, place.shrinksTitle, isSmall = place.hasSmallTitle && Otx.window.isNarrow)
        layer.content(this, layer::close)
    }

/** @param fills whether it takes the width that it may have, by default only on phones */
@Composable
private fun PromptCard(
    title: String,
    isClosing: Boolean,
    onDismiss: () -> Unit,
    onGone: () -> Unit,
    alignment: Alignment,
    maxWidth: Dp = 640.dp,
    fills: Boolean = LocalShellLayout.current.isPhone,
    content: @Composable ColumnScope.() -> Unit,
) {
    val motion = rememberLayerMotion(isClosing, onDismiss, onGone, LayerMove.Prompt)
    val shade = Color.Black.copy(alpha = if (isClosing) 0f else PROMPT_SCRIM)
    BehindSystemBars(BarLevel.Layer, shade, shade)
    Box(Modifier.fillMaxSize()) {
        Scrim(PROMPT_SCRIM, motion, enabled = !isClosing, onDismiss = onDismiss)
        FittingColumn(
            Modifier
                .align(alignment)
                .windowInsetsPadding(WindowInsets.safeDrawing)
                .imePadding()
                .padding(LocalShellLayout.current.tvMargin)
                .padding(if (LocalShellLayout.current.isPhone) 8.dp else 15.dp)
                .widthIn(max = maxWidth)
                .graphicsLayer {
                    val hidden = 1f - motion.visible
                    alpha = motion.opacity
                    // It leaves with half of the movement.
                    val distance = if (isClosing) 0.5f else 1f
                    scaleX = 1f - hidden * 0.1f * distance
                    scaleY = scaleX
                    translationY = hidden * 16.dp.toPx() * distance
                }
                .promptCard()
                .leaves(isClosing)
                .keyFocusArea(Unit, traps = true)
                .semantics { paneTitle = title }
                .then(if (fills) Modifier.fillMaxWidth() else Modifier),
            inset = 12.dp,
            horizontalAlignment = Alignment.CenterHorizontally,
            content = content,
        )
    }
}

internal const val PROMPT_SCRIM = 0.7f

/** The surface of everything that opens in the middle of the window. */
@Composable
internal fun Modifier.promptCard(dim: Float = PROMPT_SCRIM): Modifier {
    val shape = Otx.shapes.medium
    // Nothing in the card lets touches through to what closes it.
    return elevation(Elevation.Prompt, shape).clip(shape).raisedCardBackground(shape, dim, hasOwnGlow = true).pointerInput(Unit) {}
}

@Composable
private fun PromptButtons(buttons: List<PromptButton>, firstButton: FocusRequester, onSelect: (PromptButton) -> Unit) = FtButtonGroup(Modifier.padding(bottom = 5.dp), margin = 0.dp) {
    buttons.forEachIndexed { index, button ->
        val isLast = index == buttons.lastIndex && buttons.size > 1
        FtButton(
            button.label,
            { onSelect(button) },
            if (index == 0) Modifier.focusRequester(firstButton) else Modifier,
            button.icon,
            if (isLast && !button.destructive) ButtonVariant.Outlined else ButtonVariant.Tonal,
            if (button.destructive) Tone.Destructive else if (index == 0) Tone.Primary else Tone.Accent,
        )
    }
}
