package org.opentubex.app.design

import android.view.WindowManager
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.opentubex.app.core.t
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.overlays.PromptTitle
import org.opentubex.app.shell.overlays.promptCard
import org.opentubex.app.shell.overlays.promptInset
import org.opentubex.app.shell.overlays.promptWidth

/**
 * A small dialog in the middle of the window, for a control that needs more room
 * for a moment, such as the options of a select. Its list scrolls inside of it.
 *
 * @param onClosed called once it is gone. The function that [content] gets starts that.
 */
@Composable
fun FtCompactSheet(
    title: String,
    onClosed: () -> Unit,
    showsHeader: Boolean = true,
    maxWidth: Dp = 400.dp,
    content: @Composable ColumnScope.(close: () -> Unit) -> Unit,
) = FtDialogWindow(onClosed, DialogLook.Compact) { close, motion ->
    val shape = Otx.shapes.extraLarge
    FittingColumn(
        motion
            .padding(horizontal = 20.dp, vertical = 16.dp)
            .widthIn(max = maxWidth)
            .fillMaxWidth()
            .elevation(Elevation.Dialog, shape)
            .clip(shape)
            .blursBackdrop(LocalBackdrop.current, Otx.colors.blurs.card, shape, DialogLook.Compact.scrim)
            .background(Otx.colors.card)
            .pointerInput(Unit) { detectTapGestures { } }
            .semantics { paneTitle = title },
    ) {
        if (showsHeader) {
            Row(
                Modifier.padding(start = 24.dp, top = 12.dp, end = 8.dp, bottom = 4.dp),
                Arrangement.spacedBy(8.dp),
                Alignment.CenterVertically,
            ) {
                Text(title, Modifier.weight(1f).semantics { heading() }, maxLines = 2, overflow = TextOverflow.Ellipsis, style = Otx.type.sheetTitle)
                FtIconButton("xmark", t("Close"), close, size = Otx.window.touchTarget, iconSize = 16.dp)
            }
        }
        content(close)
    }
}

/**
 * A dialog that asks for something, with its buttons below what scrolls in it.
 *
 * @param fillsPhones whether [maxWidth] only counts in windows that are larger than a phone's
 * @param spreadsButtons as [FtButtonGroup] does
 * @param icon stands before the title, which then is at the start, with the buttons at the end
 * @param content below the title. Lists in it take a weight, see [FittingColumn].
 */
@Composable
fun FtPromptDialog(
    title: String,
    onClosed: () -> Unit,
    maxWidth: Dp = 480.dp,
    fillsPhones: Boolean = true,
    spreadsButtons: Boolean = false,
    icon: String? = null,
    buttons: @Composable (close: () -> Unit) -> Unit,
    content: @Composable ColumnScope.(close: () -> Unit) -> Unit,
) = FtDialogWindow(onClosed, DialogLook.Prompt) { close, motion ->
    FittingColumn(
        motion
            .padding(if (LocalShellLayout.current.isPhone) 8.dp else 15.dp)
            .widthIn(max = promptWidth(maxWidth, fillsPhones))
            .fillMaxWidth()
            .promptCard()
            .semantics { paneTitle = title },
        inset = 12.dp,
    ) {
        val sides = Modifier.fillMaxWidth().padding(horizontal = promptInset)
        PromptTitle(title, sides, icon = icon)
        content(close)
        if (icon == null) FtButtonGroup(sides.padding(top = 10.dp), spreads = spreadsButtons) { buttons(close) }
        else FtButtonGroup(sides.padding(top = 20.dp), Alignment.End, margin = 0.dp) { buttons(close) }
    }
}

/**
 * How a dialog looks and moves.
 *
 * @property scrim how dark it is behind
 * @property fadesIn whether that comes with the dialog, instead of with the first frame of its window
 * @property smallest the size that it grows from
 * @property rise the way that it comes up, and [sink] the one that it leaves by
 */
internal enum class DialogLook(val scrim: Float, val fadesIn: Boolean, val smallest: Float, val rise: Dp, val sink: Dp) {
    Compact(0.55f, fadesIn = false, 1f, 24.dp, 24.dp),
    Prompt(0.7f, fadesIn = true, 0.9f, 16.dp, 8.dp),
    /** Pictures that fill the window. */
    Viewer(0.92f, fadesIn = true, 0.95f, 12.dp, 12.dp),
    /** Leaves the interface behind it as it is. */
    Bare(0f, fadesIn = false, 0.95f, 12.dp, 12.dp),
}

/**
 * Holds a window back while the app is locked. The lock screen is a window too,
 * which one that opens later would cover. A window that is open already is
 * below it, and stays as it is.
 */
internal class WindowGate(private val isLocked: () -> Boolean) {
    private var hasOpened = false

    fun opens(): Boolean {
        if (!hasOpened) hasOpened = !isLocked()
        return hasOpened
    }
}

/**
 * The window of a dialog, with the app's sizes, scrim and motion. Tapping beside
 * the dialog and Back close it.
 */
@Composable
internal fun FtDialogWindow(
    onClosed: () -> Unit,
    look: DialogLook,
    content: @Composable (close: () -> Unit, motion: Modifier) -> Unit,
) {
    var isOpen by remember { mutableStateOf(true) }
    val close = remember { { isOpen = false } }
    val closed by rememberUpdatedState(onClosed)
    val gate = remember { WindowGate { PlayerSlot.isAppLocked } }
    if (!gate.opens()) return
    // A dialog is a view of its own, which would take the sizes of the system again.
    val density = LocalDensity.current
    // Its margin for TVs is in the insets of the main window only.
    val outer = WindowInsets.systemBars
    Dialog(close, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        val window = (LocalView.current.parent as DialogWindowProvider).window
        SideEffect {
            // The system would dim what is behind in an animation of its own, which starts late.
            window.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
            window.setWindowAnimations(0)
            // The scrim is dark behind the bars of light themes too.
            window.setBarIcons(dark = false)
        }
        LaunchedEffect(window) { window.drawBehindCutout() }
        val dim = remember { Animatable(if (look.fadesIn) 0f else 1f) }
        val entered = remember { Animatable(0f) }
        var hasContent by remember { mutableStateOf(false) }
        LaunchedEffect(isOpen) {
            if (isOpen) {
                launch { dim.animateTo(1f, OtxMotion.defaultEffects()) }
                // The scrim shows at once, also where the content takes long to compose.
                withFrameNanos {}
                hasContent = true
                withFrameNanos {}
                entered.animateTo(1f, if (look == DialogLook.Compact) OtxMotion.slowSpatial() else OtxMotion.defaultSpatial())
            } else {
                coroutineScope {
                    launch { dim.animateTo(0f, OtxMotion.defaultEffects()) }
                    entered.animateTo(0f, OtxMotion.defaultEffects())
                }
                closed()
            }
        }
        GrayscaleWindow()
        CompositionLocalProvider(LocalDensity provides density, LocalContentColor provides Otx.colors.text, LocalBackdrop provides (LocalBackdrop.current ?: LocalWindowBackdrop.current)) {
            Box(Modifier.fillMaxSize()) {
                // Beside the dialog instead of around it, where it would also get the taps that nothing in the dialog takes.
                Box(
                    Modifier.fillMaxSize().drawBehind { drawRect(Color.Black, alpha = look.scrim * dim.value.coerceIn(0f, 1f)) }
                        .pointerInput(Unit) { detectTapGestures { close() } },
                )
                Box(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing.union(outer)).padding(LocalShellLayout.current.tvMargin), Alignment.Center) {
                    if (hasContent) content(
                        close,
                        Modifier.graphicsLayer {
                            val hidden = 1f - entered.value
                            alpha = entered.value.coerceIn(0f, 1f)
                            scaleX = 1f - hidden * (1f - if (isOpen) look.smallest else (1f + look.smallest) / 2)
                            scaleY = scaleX
                            translationY = hidden * (if (isOpen) look.rise else look.sink).toPx()
                        },
                    )
                }
            }
        }
    }
}
