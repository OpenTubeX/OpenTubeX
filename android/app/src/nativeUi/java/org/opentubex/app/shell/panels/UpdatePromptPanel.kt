package org.opentubex.app.shell.panels

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.LinkInteractionListener
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.fromHtml
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import org.opentubex.app.core.Core
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtButtonGroup
import org.opentubex.app.design.FtLinearProgress
import org.opentubex.app.design.Otx
import org.opentubex.app.design.SelectionContainer
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.linkStyles
import org.opentubex.app.items.cards.LinkedText
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.NoInput
import org.opentubex.app.shell.ReleaseNote
import org.opentubex.app.shell.UpdatePrompt
import org.opentubex.app.shell.UrlInput
import org.opentubex.app.shell.overlays.PanelPlace
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.rememberSlice
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellType

/** Opens the release notes once the core shows an update, and closes them with it. */
@Composable
internal fun UpdatePrompts() {
    val update = rememberSlice<UpdatePrompt?>("shell.update", null)
    val isOpen = update != null
    LaunchedEffect(isOpen) {
        if (!isOpen) return@LaunchedEffect
        var isAnswered = false
        ShellOverlays.openPanel(PanelPlace.Middle, 800.dp, title = {
            val shown = rememberSlice<UpdatePrompt?>("shell.update", null)
            var title by remember { mutableStateOf(update.title) }
            if (shown != null) title = shown.title
            title
        }) { close ->
            val shown = rememberSlice<UpdatePrompt?>("shell.update", update)
            LaunchedEffect(shown == null) {
                if (shown == null) {
                    isAnswered = true
                    close()
                }
            }
            if (shown != null) ReleaseNotes(shown, close)
            // Back and Close put the update off, which keeps its toast.
            androidx.compose.runtime.DisposableEffect(Unit) { onDispose { if (!isAnswered) Core.launch("shell.closeUpdate", NoInput()) } }
        }
    }
}

@Composable
private fun ColumnScope.ReleaseNotes(update: UpdatePrompt, close: () -> Unit) {
    val notes = remember(update.blocks) { update.blocks.byAlert() }
    val list = rememberLazyListState()
    LazyColumn(Modifier.weight(1f, fill = LocalShellLayout.current.isPhone).fillMaxWidth().ftScrollbar(list), list, PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        items(notes.size) { ReleaseNotes(notes[it]) }
    }
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
        val progress = update.progress
        if (progress != null) {
            val installs = progress.state == "installing"
            FtLinearProgress(if (installs) null else ({ progress.percent / 100f }), Modifier.fillMaxWidth())
            Text(if (installs) t("App Update.Installing") else t("App Update.Downloading", "percent" to progress.percent), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = Otx.type.body)
        } else if (update.updater != null) Text(t("App Update.Updated By App", "app" to update.updater), style = Otx.type.body, textAlign = TextAlign.Center)
        FtButtonGroup {
            when {
                progress != null -> FtButton(t("Cancel"), { Core.launch("shell.cancelUpdate", NoInput()) }, icon = "ban")
                update.updater != null -> FtButton(t("App Update.Open App", "app" to update.updater), { Core.launch("shell.openUpdater", NoInput()) }, icon = "arrow-up-right-from-square")
                update.canInstall -> FtButton(t("App Update.Update"), { Core.launch("shell.installUpdate", NoInput()) }, icon = "download")
                else -> FtButton(t("Download From Site"), { Core.launch("shell.openDownloadsPage", NoInput()) }, icon = "download")
            }
            FtButton(t("About.Donate"), { Core.launch("shell.openDonatePage", NoInput()) }, icon = "heart")
            FtButton(t("Close"), close, icon = "xmark", variant = ButtonVariant.Outlined)
        }
    }
}

/** The blocks of an alert follow each other and show as one. */
private fun List<ReleaseNote>.byAlert(): List<List<ReleaseNote>> {
    val groups = ArrayList<ArrayList<ReleaseNote>>()
    for (note in this) {
        val group = groups.lastOrNull()?.takeIf { note.alert != null && it.first().alert == note.alert }
        if (group == null) groups += arrayListOf(note) else group += note
    }
    return groups
}

/** The icon and colors that GitHub has for an alert, on a light and on a dark page. */
private class AlertLook(val icon: String?, val onLight: Color, val onDark: Color)

private val ALERTS = mapOf(
    "note" to AlertLook("circle-info", Color(0xFF0969DA), Color(0xFF4493F8)),
    "tip" to AlertLook("lightbulb", Color(0xFF1A7F37), Color(0xFF3FB950)),
    "important" to AlertLook("comment-exclamation", Color(0xFF8250DF), Color(0xFFAB7DF8)),
    "warning" to AlertLook("triangle-exclamation", Color(0xFF9A6700), Color(0xFFD29922)),
    "caution" to AlertLook("octagon-exclamation", Color(0xFFD1242F), Color(0xFFF85149)),
)

@Composable
private fun ReleaseNotes(notes: List<ReleaseNote>) = SelectionContainer {
    val alert = notes.first().alert
    if (alert == null) {
        NoteContent(notes.first())
        return@SelectionContainer
    }
    val look = ALERTS[alert]
    val color = if (look == null) Otx.colors.textSecondary else if (Otx.colors.isDark) look.onDark else look.onLight
    Column(
        Modifier.fillMaxWidth().drawBehind {
            val x = if (layoutDirection == LayoutDirection.Rtl) size.width - 2.dp.toPx() else 2.dp.toPx()
            drawLine(color, Offset(x, 0f), Offset(x, size.height), 4.dp.toPx())
        }.padding(horizontal = 16.dp, vertical = 8.dp),
        Arrangement.spacedBy(8.dp),
    ) {
        if (look?.icon != null) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            ShellIcon(look.icon, size = 22.dp, tint = color)
            // Release notes are in English, and so are GitHub's names for these.
            Text(alert.replaceFirstChar(Char::uppercase), color = color, style = ShellType.style(16, 24, FontWeight.SemiBold))
        }
        for (note in notes) NoteContent(note)
    }
}

@Composable
private fun NoteContent(note: ReleaseNote) {
    val links = linkStyles()
    // Links go through the app, which asks first when the user wants that.
    val text = remember(note.html, links) {
        AnnotatedString.fromHtml(
            note.html,
            linkStyles = links,
            linkInteractionListener = LinkInteractionListener { target -> (target as? LinkAnnotation.Url)?.let { Core.launch("shell.openExternalLink", UrlInput(it.url)) } },
        )
    }
    when (note.type) {
        "heading" -> LinkedText(text, if (note.level <= 2) ShellType.title else ShellType.body.copy(fontWeight = FontWeight.Bold), Modifier.padding(top = 8.dp).semantics { heading() })
        "item" -> Row(Modifier.padding(start = 16.dp * note.level), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(note.label, Modifier.width(18.dp), style = ShellType.body)
            LinkedText(text, ShellType.body)
        }
        "code" -> Text(text, Modifier.fillMaxWidth().background(Otx.colors.cardInset, Otx.shapes.small).padding(12.dp), style = ShellType.supporting, fontFamily = FontFamily.Monospace)
        "image" -> AsyncImage(note.url, note.label, Modifier.fillMaxWidth().clip(Otx.shapes.medium))
        "divider" -> Box(Modifier.fillMaxWidth().height(lineWidth()).background(Otx.colors.divider))
        else -> LinkedText(text, ShellType.body)
    }
}
