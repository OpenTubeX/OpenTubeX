package org.opentubex.app.library

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtButtonGroup
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtLinearProgress
import org.opentubex.app.design.Otx
import org.opentubex.app.design.Tone
import org.opentubex.app.design.scrollsWithBar
import org.opentubex.app.design.userText
import org.opentubex.app.items.act
import org.opentubex.app.items.sheets.SheetRow
import org.opentubex.app.items.showSheet
import org.opentubex.app.shell.NoInput
import org.opentubex.app.shell.overlays.OverlayLayer
import org.opentubex.app.shell.overlays.PromptPlace
import org.opentubex.app.shell.overlays.promptButtonGap
import org.opentubex.app.shell.overlays.promptInset
import org.opentubex.app.shell.rememberSlice

@Serializable
private data class RecentFile(val id: String, val title: String, val details: String, val icon: String, val progress: Float? = null)

@Serializable
private data class ChooseFiles(val folder: Boolean)

@Serializable
private data class FileId(val id: String)

/** Plays files of this device, like OpenFilePrompt.vue. The core closes it once a file opens. */
internal fun showOpenFile(onClosed: () -> Unit): OverlayLayer = showSheet(t("Local Files.Open File"), onClosed, PromptPlace(600.dp, shrinksTitle = false)) { close ->
    val recent = rememberSlice("localFiles.recent", emptyList<RecentFile>())
    Column(Modifier.weight(1f, fill = false).scrollsWithBar().fillMaxWidth().padding(horizontal = promptInset), Arrangement.spacedBy(16.dp)) {
        Text(t("Local Files.Description"), Modifier.fillMaxWidth(), Otx.colors.textSecondary, textAlign = TextAlign.Center, style = Otx.type.plain)
        FtButtonGroup(Modifier.fillMaxWidth()) {
            FtButton(t("Local Files.Choose Files"), { act("localFiles.choose", ChooseFiles(folder = false)) }, icon = "file-video", tone = Tone.Primary)
            FtButton(t("Local Files.Open Folder"), { act("localFiles.choose", ChooseFiles(folder = true)) }, icon = "folder-open", variant = ButtonVariant.Tonal)
        }
        if (recent.isNotEmpty()) Column {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                Text(t("Local Files.Recent Files"), Modifier.weight(1f).semantics { heading() }, style = Otx.type.sectionTitle)
                FtButton(t("Local Files.Clear Recent Files"), { act("localFiles.clearRecent", NoInput()) }, icon = "trash", variant = ButtonVariant.Text)
            }
            for (file in recent) RecentFileRow(file)
        }
    }
    FtButtonGroup(Modifier.fillMaxWidth().padding(start = promptInset, top = promptButtonGap, end = promptInset)) { FtButton(t("Close"), close, icon = "xmark", variant = ButtonVariant.Outlined) }
}

@Composable
private fun RecentFileRow(file: RecentFile) = SheetRow({ act("localFiles.openRecent", FileId(file.id)) }, minHeight = 56.dp) {
    FtIcon(file.icon, null, Modifier.size(24.dp), Otx.colors.textSecondary)
    Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
        Text(file.title, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.body.userText())
        Text(file.details, color = Otx.colors.textSecondary, style = Otx.type.supporting)
        file.progress?.let { FtLinearProgress({ it }, Modifier.padding(top = 4.dp).fillMaxWidth(), flat = true) }
    }
}
