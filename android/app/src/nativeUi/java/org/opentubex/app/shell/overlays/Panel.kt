package org.opentubex.app.shell.overlays

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.t
import org.opentubex.app.design.BarLevel
import org.opentubex.app.design.BehindSystemBars
import org.opentubex.app.design.Elevation
import org.opentubex.app.design.LocalBackdrop
import org.opentubex.app.design.Otx
import org.opentubex.app.design.blursBackdrop
import org.opentubex.app.design.elevation
import org.opentubex.app.design.hyphenated
import org.opentubex.app.design.keyFocusArea
import org.opentubex.app.design.leaves
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.raisedCardBackground
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.ShellLayout
import org.opentubex.app.shell.bars.HEADER_HEIGHT
import org.opentubex.app.shell.bars.TAB_STRIP_HEIGHT
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.ui.ShellIconButton

/** A panel that covers a phone's window, and has the place it asks for in wider ones. */
@Composable
internal fun Panel(layer: PanelLayer, onGone: () -> Unit) {
    val layout = LocalShellLayout.current
    val fillsWindow = layout.isPhone && layer.place != PanelPlace.Palette
    val motion = rememberLayerMotion(
        layer.isClosing, layer::close, onGone,
        when {
            fillsWindow -> LayerMove.Page
            layer.place == PanelPlace.Palette -> LayerMove.Palette
            layer.place == PanelPlace.Middle -> LayerMove.Prompt
            else -> LayerMove.Sheet
        },
    )
    val scrim = if (layer.place == PanelPlace.Palette) PALETTE_SCRIM else PROMPT_SCRIM
    val behindBars = when {
        layer.isClosing || !fillsWindow && layer.place == PanelPlace.Dropdown -> Color.Transparent
        fillsWindow -> Otx.colors.card
        else -> Color.Black.copy(alpha = scrim)
    }
    BehindSystemBars(BarLevel.Layer, behindBars, behindBars)
    val title = layer.title()
    val back = layer.onBack()
    Box(Modifier.fillMaxSize()) {
        when {
            fillsWindow -> {}
            // The page stays as it is behind a menu, and only takes no taps.
            layer.place == PanelPlace.Dropdown -> Box(Modifier.fillMaxSize().pointerInput(layer) { detectTapGestures { layer.close() } })
            else -> Scrim(scrim, motion, enabled = !layer.isClosing, onDismiss = layer::close)
        }
        Column(
            Modifier
                .then(if (fillsWindow) Modifier.fillMaxSize() else framePlace(layer, layout))
                .graphicsLayer {
                    alpha = motion.opacity
                    if (fillsWindow) {
                        translationY = (1f - motion.visible) * 24.dp.toPx()
                    } else {
                        if (layer.place == PanelPlace.Dropdown) transformOrigin = TransformOrigin(1f, 0f)
                        translationY = (motion.visible - 1f) * 8.dp.toPx()
                        // The command palette hardly grows.
                        scaleX = 1f - (1f - motion.visible) * if (layer.place == PanelPlace.Palette) 0.015f else 0.06f
                        scaleY = scaleX
                    }
                }
                .then(if (fillsWindow) Modifier.blursBackdrop(LocalBackdrop.current, Otx.colors.blurs.card, RectangleShape).background(Otx.colors.card).padding(layout.tvMargin).windowInsetsPadding(WindowInsets.safeDrawing) else frameLook(layer))
                // Nothing in the panel lets touches through to the page.
                .pointerInput(Unit) {}
                .imePadding()
                .leaves(layer.isClosing)
                .keyFocusArea(Unit, traps = true)
                .semantics { paneTitle = title },
        ) {
            if (fillsWindow || (layer.place != PanelPlace.Palette && !layer.hidesHeaderWhenWide) || back != null) PanelHeader(layer, title, back, fillsWindow)
            Column(if (fillsWindow) Modifier.weight(1f).fillMaxWidth() else Modifier.weight(1f, fill = false)) {
                layer.content(this, layer::close)
            }
        }
    }
    BackHandler(enabled = back != null && !layer.isClosing) { back?.invoke() }
}

private const val PALETTE_SCRIM = 0.68f

/** Where a panel of a wide window is. */
@Composable
private fun BoxScope.framePlace(layer: PanelLayer, layout: ShellLayout): Modifier {
    val bars = if (layout.isTv) 0.dp else HEADER_HEIGHT + if (layout.isTablet && TabStore.tabsEnabled) TAB_STRIP_HEIGHT else 0.dp
    val insets = WindowInsets.safeDrawing.asPaddingValues()
    val height = layout.height - insets.calculateTopPadding() - insets.calculateBottomPadding()
    val inWindow = Modifier.windowInsetsPadding(WindowInsets.safeDrawing)
    return when (layer.place) {
        PanelPlace.Dropdown -> {
            val window = LocalWindowInfo.current.containerSize.width
            val end = with(LocalDensity.current) { layer.anchor?.run { if (LocalLayoutDirection.current == LayoutDirection.Rtl) left else window - right }?.toDp() }
            val place = if (end == null) inWindow.align(Alignment.TopEnd).offset(y = bars - 2.dp).padding(end = 6.dp)
            else Modifier.align(Alignment.TopEnd).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Vertical)).offset(y = bars + 4.dp).padding(end = end)
            place.width(minOf(layer.width, layout.width - 20.dp)).heightIn(max = height - bars - 12.dp)
        }
        PanelPlace.Middle -> inWindow.align(Alignment.Center).padding(15.dp).widthIn(max = layer.width).fillMaxWidth()
        PanelPlace.Palette -> {
            val isNarrow = layout.width <= 520.dp
            val top = if (isNarrow) 12.dp else minOf(layout.height * 0.14f, 120.dp)
            inWindow.align(Alignment.TopCenter).padding(horizontal = if (isNarrow) 8.dp else 16.dp).padding(top = top, bottom = if (isNarrow) 12.dp else 24.dp)
                .widthIn(max = layer.width).fillMaxWidth().heightIn(max = if (isNarrow) height else 680.dp)
        }
    }
}

@Composable
private fun frameLook(layer: PanelLayer): Modifier {
    if (layer.place == PanelPlace.Middle) return Modifier.promptCard()
    val shape = if (layer.place == PanelPlace.Dropdown) Otx.shapes.large else Otx.shapes.medium
    return Modifier.elevation(if (layer.place == PanelPlace.Palette) Elevation.Prompt else Elevation.Dropdown, shape).clip(shape).raisedCardBackground(shape, dim = if (layer.place == PanelPlace.Palette) PALETTE_SCRIM else 0f)
        .then(if (layer.place == PanelPlace.Palette) Modifier.border(lineWidth(1.dp), Otx.colors.divider, shape) else if (layer.anchor != null) Modifier.border(lineWidth(1.dp), Otx.colors.border.copy(alpha = Otx.colors.border.alpha * 0.55f), shape) else Modifier)
}

@Composable
private fun PanelHeader(layer: PanelLayer, title: String, back: (() -> Unit)?, fillsWindow: Boolean) {
    // A menu closes with a tap beside it, like the select fields' lists.
    val closes = fillsWindow || layer.place != PanelPlace.Dropdown
    val button = if (closes) 48.dp else 36.dp
    Row(
        Modifier.fillMaxWidth().heightIn(min = if (fillsWindow) 64.dp else if (closes) 52.dp else if (back != null) 48.dp else 56.dp).padding(start = if (fillsWindow) 20.dp else if (back != null) 8.dp else 16.dp, end = if (closes) 12.dp else 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (back != null) ShellIconButton("arrow-left", t("Back"), back, size = button, iconSize = 20.dp)
        Text(
            title,
            Modifier.weight(1f).semantics { heading() },
            style = (if (closes || back != null) Otx.type.panelTitle else Otx.type.rowTitle).hyphenated(),
            textAlign = if (fillsWindow || back == null) TextAlign.Start else TextAlign.Center,
        )
        Row(verticalAlignment = Alignment.CenterVertically) { layer.actions(this, layer::close) }
        if (closes) ShellIconButton("xmark", t("Close"), layer::close, iconSize = 16.dp)
    }
    Box(Modifier.fillMaxWidth().height(lineWidth(1.dp)).background(Otx.colors.divider))
}
