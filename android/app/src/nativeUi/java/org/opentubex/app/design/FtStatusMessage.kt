package org.opentubex.app.design

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.foundation.background
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch

/** Longer messages are sentences that explain something, which read better at the size of text. */
private const val LONG_MESSAGE = 80

/**
 * A page or list that has nothing to show, and what helps against that.
 *
 * @param isError for failures. Empty lists and content that is missing or not
 *   supported are none, and look calmer.
 * @param compact a row beside other content, such as below results that loaded before the rest failed
 * @param beside puts the icon beside the text, where a column would be too high
 * @param actions buttons, such as one that tries again
 */
@Composable
fun FtStatusMessage(
    message: String,
    modifier: Modifier = Modifier,
    icon: String = "circle-exclamation",
    description: String? = null,
    isError: Boolean = false,
    compact: Boolean = false,
    beside: Boolean = false,
    /** For the menus of wide windows, which are as narrow as a phone and have smaller text. */
    inMenu: Boolean = false,
    actions: (@Composable () -> Unit)? = null,
) {
    val colors = Otx.colors
    val container = colors.token(if (isError) "status-error-container" else "status-neutral-container", colors.cardInset)
    val content = if (isError) colors.errorText else colors.textSecondary
    // It enters once, and not again when a list brings it back.
    var entered by rememberSaveable { mutableStateOf(false) }
    val fade = remember { Animatable(if (entered) 1f else 0f) }
    val shape = remember { Animatable(if (entered) 1f else 0f) }
    LaunchedEffect(Unit) {
        entered = true
        launch { fade.animateTo(1f, OtxMotion.defaultEffects()) }
        shape.animateTo(1f, OtxMotion.slowSpatial())
    }
    val badge: @Composable (Dp) -> Unit = { size ->
        Box(Modifier.size(size), Alignment.Center) {
            Box(
                Modifier
                    .size(size)
                    .graphicsLayer {
                        scaleX = 0.4f + 0.6f * shape.value
                        scaleY = scaleX
                        rotationZ = -60f * (1 - shape.value)
                    }
                    .background(container, remember { PolygonShape(OtxPolygons.cookie9) }),
            )
            FtIcon(icon, null, Modifier.size(size * 0.5f), content)
        }
    }
    val announced = Modifier.semantics { if (isError) liveRegion = LiveRegionMode.Assertive }
    if (compact) {
        Row(
            modifier
                .fillMaxWidth()
                .graphicsLayer { alpha = fade.value }
                .background(container.copy(alpha = container.alpha * 0.5f), Otx.shapes.large)
                .padding(12.dp),
            Arrangement.spacedBy(16.dp),
            Alignment.CenterVertically,
        ) {
            badge(48.dp)
            Column(Modifier.weight(1f).then(announced), Arrangement.spacedBy(8.dp)) {
                Text(message, style = Otx.type.body.copy(lineHeight = 22.4.sp, fontWeight = FontWeight.Medium))
                if (description != null) Text(description, color = colors.textSecondary, style = Otx.type.plain)
            }
            actions?.invoke()
        }
        return
    }
    if (beside) {
        Row(
            modifier.graphicsLayer { alpha = fade.value }.padding(horizontal = 16.dp, vertical = 12.dp),
            Arrangement.spacedBy(16.dp),
            Alignment.CenterVertically,
        ) {
            badge(56.dp)
            Column(Modifier.weight(1f, fill = false).then(announced)) {
                Text(message, style = Otx.type.statusTitle.copy(fontSize = 16.sp, lineHeight = 24.sp))
                if (description != null) Text(description, Modifier.padding(top = 4.dp), colors.textSecondary, style = Otx.type.plain)
                if (actions != null) Box(Modifier.padding(top = 8.dp)) { actions() }
            }
        }
        return
    }
    val narrow = inMenu || Otx.window.isNarrow
    Column(
        modifier
            .fillMaxWidth()
            .graphicsLayer { alpha = fade.value }
            .padding(horizontal = 16.dp, vertical = if (narrow) 20.dp else 40.dp),
        Arrangement.spacedBy(if (narrow) 12.dp else 20.dp),
        Alignment.CenterHorizontally,
    ) {
        badge(if (narrow) 64.dp else 96.dp)
        Column(
            Modifier
                .widthIn(max = 520.dp)
                .graphicsLayer { translationY = 12.dp.toPx() * (1 - fade.value) }
                .then(announced),
            Arrangement.spacedBy(8.dp),
            Alignment.CenterHorizontally,
        ) {
            val style = if (message.length > LONG_MESSAGE) Otx.type.body else Otx.type.statusTitle
            Text(message, textAlign = TextAlign.Center, style = style.copy(lineBreak = LineBreak.Heading))
            if (description != null) Text(description, color = colors.textSecondary, textAlign = TextAlign.Center, style = (if (inMenu) Otx.type.supporting else Otx.type.plain).copy(lineBreak = LineBreak.Paragraph))
        }
        if (actions != null) FtButtonGroup(Modifier.padding(top = 3.dp)) { actions() }
    }
}
