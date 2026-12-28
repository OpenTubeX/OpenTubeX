package org.opentubex.app.shell.find

import android.view.ViewTreeObserver
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.t
import org.opentubex.app.design.Elevation
import org.opentubex.app.design.Otx
import org.opentubex.app.design.elevation
import org.opentubex.app.design.leavesWithArrowKeys
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.tabular
import org.opentubex.app.design.usesKeys
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.keys.ShownControls
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellIconButton
import org.opentubex.app.shell.ui.ShellType

private val MATCH = Color(0xFFFFE15A)
private val MATCH_TEXT = Color(0xFF111111)
private val CURRENT = Color(0xFFE84100)

/**
 * The bar that finds text in the page, and the marks over what it found.
 *
 * @param top the height of the bars above the page
 */
@Composable
internal fun BoxScope.FindLayer(top: Dp) {
    if (!FindInPage.isOpen) return
    // The page draws after it scrolled, loaded or changed, and its matches are somewhere else then.
    val view = LocalView.current
    DisposableEffect(view) {
        var isPosted = false
        val search = Runnable {
            isPosted = false
            FindInPage.search()
        }
        val listener = ViewTreeObserver.OnPreDrawListener {
            if (!isPosted && FindInPage.query.isNotBlank()) {
                isPosted = true
                view.postOnAnimation(search)
            }
            true
        }
        view.viewTreeObserver.addOnPreDrawListener(listener)
        onDispose {
            view.viewTreeObserver.removeOnPreDrawListener(listener)
            view.removeCallbacks(search)
        }
    }
    Box(Modifier.fillMaxSize().clearAndSetSemantics {}.drawBehind {
        val frame = ShownControls.mainScroller()?.boundsInRoot
        val current = FindInPage.current
        clipRect(top = frame?.top ?: 0f, bottom = frame?.bottom ?: size.height) {
            FindInPage.matches.forEachIndexed { index, match -> drawMatch(match, index == current) }
        }
    })
    BackHandler(onBack = FindInPage::close)
    FindBar(top)
}

/** The match with a fill behind its text, which is drawn again in a color that can be read on that. */
private fun DrawScope.drawMatch(match: FindInPage.Match, isCurrent: Boolean) {
    val shape = match.layout.getPathForRange(match.range.first, match.range.last + 1)
    val origin = match.origin
    translate(origin.x, origin.y) {
        drawPath(shape, if (isCurrent) CURRENT else MATCH)
        clipPath(shape) { drawText(match.layout, if (isCurrent) Color.White else MATCH_TEXT) }
    }
}

@Composable
private fun BoxScope.FindBar(top: Dp) {
    val layout = LocalShellLayout.current
    val isNarrow = layout.width <= 680.dp
    val colors = Otx.colors
    val focus = remember { FocusRequester() }
    var field by remember { mutableStateOf(TextFieldValue(FindInPage.query)) }
    var isFocused by remember { mutableStateOf(false) }
    LaunchedEffect(FindInPage.focusRequests) {
        field = field.copy(selection = TextRange(0, field.text.length))
        focus.requestFocus()
    }
    val showsFocus = isFocused && usesKeys()
    val label = t("Find in page")
    val place = if (isNarrow) Modifier.align(Alignment.TopCenter).windowInsetsPadding(WindowInsets.safeDrawing).padding(start = 8.dp, top = 12.dp, end = 8.dp).fillMaxWidth()
    else Modifier.align(Alignment.TopEnd).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal)).padding(top = top + 10.dp, end = 18.dp).width(minOf(440.dp, layout.width - 36.dp))
    val matches = FindInPage.matches
    val status = when {
        FindInPage.query.isBlank() -> ""
        matches.isEmpty() -> if (FindInPage.hasMore) "" else t("No matches")
        // Lists load as they are scrolled, so there can be more than it knows of.
        else -> "${FindInPage.current + 1}/${matches.size}${if (FindInPage.hasMore) "+" else ""}"
    }
    Row(
        place.elevation(Elevation.Menu, Otx.shapes.full).background(colors.searchBar, Otx.shapes.full)
            .border(lineWidth(if (showsFocus) 2.dp else 1.dp), if (showsFocus) colors.primary else colors.token("input-border-color", Color.Transparent), Otx.shapes.full)
            .height(48.dp).padding(start = if (isNarrow) 12.dp else 14.dp, end = 4.dp),
        Arrangement.spacedBy(if (isNarrow) 2.dp else 4.dp),
        Alignment.CenterVertically,
    ) {
        if (!isNarrow) ShellIcon("magnifying-glass", size = 24.dp, tint = colors.textSecondary)
        Box(Modifier.weight(1f).padding(start = 10.dp, end = 4.dp), Alignment.CenterStart) {
            if (field.text.isEmpty()) Text(label, color = colors.textSecondary, style = Otx.type.field, maxLines = 1, overflow = TextOverflow.Ellipsis)
            BasicTextField(
                field,
                {
                    val changed = it.text != field.text
                    field = it
                    if (changed) FindInPage.type(it.text)
                },
                Modifier.fillMaxWidth().focusRequester(focus).onFocusChanged { isFocused = it.isFocused }.leavesWithArrowKeys().semantics { contentDescription = label }
                    .onPreviewKeyEvent { event ->
                        if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                        when (event.key) {
                            Key.Enter, Key.NumPadEnter -> FindInPage.move(if (event.isShiftPressed) -1 else 1)
                            Key.Escape -> FindInPage.close()
                            else -> return@onPreviewKeyEvent false
                        }
                        true
                    },
                singleLine = true,
                textStyle = Otx.type.field.copy(color = colors.text),
                cursorBrush = SolidColor(colors.primary),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { FindInPage.move(1) }),
            )
        }
        Text(
            status,
            Modifier.widthIn(min = if (isNarrow) 0.dp else 40.dp).semantics { liveRegion = LiveRegionMode.Polite },
            color = colors.textSecondary, style = ShellType.style(12, 24, androidx.compose.ui.text.font.FontWeight.Medium).tabular(), textAlign = TextAlign.Center, maxLines = 1,
        )
        Box(Modifier.padding(start = if (isNarrow) 6.dp else 4.dp, end = 4.dp).width(1.dp).height(24.dp).background(if (status.isEmpty()) Color.Transparent else colors.divider))
        val tint = colors.textSecondary
        ShellIconButton("angle-up", t("Previous match"), { FindInPage.move(-1) }, size = 40.dp, tint = tint)
        ShellIconButton("angle-down", t("Next match"), { FindInPage.move(1) }, size = 40.dp, tint = tint)
        ShellIconButton("xmark", t("Close find bar"), FindInPage::close, size = 40.dp, tint = tint)
    }
}
