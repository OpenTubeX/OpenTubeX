package org.opentubex.app.shell

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.lerp
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.opentubex.app.core.t
import org.opentubex.app.design.Backdrop
import org.opentubex.app.design.BarLevel
import org.opentubex.app.design.BehindSystemBars
import org.opentubex.app.design.LocalBackdrop
import org.opentubex.app.design.LocalOtxPalette
import org.opentubex.app.design.Otx
import org.opentubex.app.design.blursBackdrop
import org.opentubex.app.design.cardBackground
import org.opentubex.app.design.keyFocusArea
import org.opentubex.app.design.recordsBackdrop
import org.opentubex.app.shell.find.FindInPage
import org.opentubex.app.shell.find.isFindable
import org.opentubex.app.shell.pages.UnavailablePage
import org.opentubex.app.shell.ui.ShellMotion
import org.opentubex.app.shell.ui.rememberBackPreview

/**
 * The settings window, which covers the tabs. It grows out of the header's
 * button for it, and Back has it return there.
 *
 * @param backdrop records its content for what opens above it
 */
@Composable
internal fun SettingsWindowHost(backdrop: Backdrop?) {
    val target = SettingsWindow.target
    // Keeps its content while it leaves.
    var shown by remember { mutableStateOf(target) }
    if (target != null) shown = target
    val scope = rememberCoroutineScope()
    var hasFocus by remember { mutableStateOf(false) }
    val current = shown ?: return
    val visible = remember { Animatable(0f) }
    LaunchedEffect(target == null) {
        if (target != null) {
            visible.animateTo(1f, ShellMotion.settle(300))
        } else {
            visible.animateTo(0f, ShellMotion.settle(220))
            val opener = SettingsWindow.takeOpener()
            if (hasFocus && opener != null) scope.launch { opener.giveBack() }
            shown = null
        }
    }
    val back = rememberBackPreview(enabled = target != null, SettingsWindow::close)
    // Custom themes can show the page through the window. Blurred, it comes from what was recorded of it before.
    val isOpaque = LocalOtxPalette.current.glow || settingsColor().alpha == 1f || (LocalBackdrop.current != null && Otx.colors.blurs.card > 0.dp)
    DisposableEffect(isOpaque) {
        SettingsWindow.coversTabs = { isOpaque && visible.value >= 1f && back() == 0f }
        onDispose { SettingsWindow.coversTabs = { false } }
    }
    val background = settingsColor()
    // The settings begin with a bar of their own.
    if (target != null) BehindSystemBars(BarLevel.Settings, top = Otx.colors.navigation.compositeOver(background), bottom = background)
    val title = t("Settings.Settings")
    val origin = SettingsWindow.buttons[current.view]
    Box(
        Modifier
            .fillMaxSize()
            .graphicsLayer {
                // The finger moves it a part of the way, and letting go the rest.
                val progress = visible.value * (1f - back() * 0.35f)
                if (origin == null) {
                    alpha = progress
                    scaleX = 0.94f + 0.06f * progress
                    scaleY = scaleX
                } else if (progress < 1f) {
                    alpha = (progress / 0.3f).coerceAtMost(1f)
                    shape = GrowingWindow(origin, progress)
                    clip = true
                }
            }
            .settingsBackground()
            .pointerInput(Unit) {}
            .padding(LocalShellLayout.current.tvMargin)
            // Matches of the find bar can be behind its keyboard, which is over the menu otherwise.
            .then(if (FindInPage.isOpen) Modifier.imePadding() else Modifier)
            .onFocusChanged { hasFocus = it.hasFocus }
            .keyFocusArea(current, traps = true)
            .semantics {
                paneTitle = title
                isFindable = true
            },
    ) {
        val content = SettingsWindow.content
        Box(Modifier.fillMaxSize().recordsBackdrop(backdrop)) {
            CompositionLocalProvider(LocalBackdrop provides backdrop) {
                if (content != null) content(current) else UnavailablePage(Route.of("settings", current.view ?: current.section ?: ""))
            }
        }
    }
}

/** The glow of a card, or a color of the window's own, through which custom themes can show the page. */
@Composable
private fun Modifier.settingsBackground(): Modifier {
    if (LocalOtxPalette.current.glow) return cardBackground(RectangleShape)
    return blursBackdrop(LocalBackdrop.current, Otx.colors.blurs.card, RectangleShape).background(settingsColor())
}

@Composable
private fun settingsColor() = Otx.colors.run { token("settings-window-bg-color", background) }

/** From the round button at [origin] to the whole window. */
private class GrowingWindow(private val origin: Rect, private val progress: Float) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline {
        val frame = lerp(origin, Rect(0f, 0f, size.width, size.height), progress)
        return Outline.Rounded(RoundRect(frame, CornerRadius(with(density) { 28.dp.toPx() } * (1f - progress) + 1f)))
    }
}
