package org.opentubex.app.library

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextIndent
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtButtonGroup
import org.opentubex.app.design.FtButtonIcon
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtTextField
import org.opentubex.app.design.LoaderSize
import org.opentubex.app.design.Otx
import org.opentubex.app.design.SelectionContainer
import org.opentubex.app.design.ShownEffect
import org.opentubex.app.design.Tone
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.outlineBounds
import org.opentubex.app.design.scrollsWithBar
import org.opentubex.app.design.userText
import org.opentubex.app.items.EffectSheets
import org.opentubex.app.items.act
import org.opentubex.app.items.cards.ItemImage
import org.opentubex.app.items.sheets.copyLink
import org.opentubex.app.items.showSheet
import org.opentubex.app.model.DownloadDetails
import org.opentubex.app.model.DownloadImport
import org.opentubex.app.model.LocalVod
import org.opentubex.app.model.PageInput
import org.opentubex.app.model.PagesInput
import org.opentubex.app.model.PickedFileState
import org.opentubex.app.shell.overlays.PromptPlace
import org.opentubex.app.shell.overlays.promptButtonGap
import org.opentubex.app.shell.overlays.promptInset
import org.opentubex.app.shell.rememberSlice

@Serializable
private data class DownloadId(val id: Long)

@Serializable
private data class UrlToCheck(val url: String)

@Serializable
private data class VodFile(val page: String, val kind: String)

private const val LOG_INTERVAL_MS = 1000L
private const val MAX_URL_LENGTH = 8192
private val sheets = AtomicInteger()

/** What a download is, and where its files are. */
internal fun showDownloadDetails(id: Long, onClosed: () -> Unit) = showSheet(t("Channel.About.Details"), onClosed, PromptPlace(512.dp)) { close ->
    val details = rememberSlice<DownloadId, DownloadDetails?>("downloads.details", DownloadId(id), null)
    if (details != null) Column(Modifier.weight(1f, fill = false).scrollsWithBar().fillMaxWidth().padding(start = promptInset, top = 12.dp, end = promptInset), horizontalAlignment = Alignment.CenterHorizontally) {
        ItemImage(details.thumbnail, Modifier.width(144.dp).aspectRatio(16f / 9f).clip(Otx.shapes.medium))
        SelectionContainer(Modifier.widthIn(max = Otx.window.width * 0.65f)) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                val centered = Otx.type.plain.copy(textAlign = TextAlign.Center)
                val small = detailStyle.copy(textAlign = TextAlign.Center)
                Text(details.title.orEmpty(), Modifier.padding(vertical = 18.7.dp), style = centered.copy(fontSize = 18.7.sp, lineHeight = 24.2.sp, fontWeight = FontWeight.Bold).userText())
                for (line in listOfNotNull(details.channel, details.currentVideo)) Text(line, Modifier.padding(bottom = 16.dp), style = centered.userText())
                if (details.summary.isNotEmpty()) Text(details.summary, Modifier.padding(bottom = 14.4.dp), Otx.colors.textSecondary, style = small)
                details.notice?.let { DownloadWarning(it) }
                val files = details.files + listOfNotNull(details.moreFiles)
                if (files.isNotEmpty()) Column(Modifier.padding(bottom = 4.dp), horizontalAlignment = Alignment.CenterHorizontally) { for (file in files) Text(file, color = Otx.colors.textSecondary, style = small) }
            }
        }
    }
    FtButtonGroup(Modifier.fillMaxWidth().padding(start = promptInset, top = promptButtonGap, end = promptInset)) { FtButton(t("Close"), close, icon = "xmark") }
}

/** What yt-dlp prints, which follows the end until the user scrolls up. */
internal fun showDownloadLog(id: Long, onClosed: () -> Unit) = showSheet(t("Downloads.Log.Title"), onClosed, PromptPlace(1200.dp)) { close ->
    val context = LocalContext.current
    val isRunning = rememberSlice<DownloadId, DownloadDetails?>("downloads.details", DownloadId(id), null)?.running == true
    var isLoaded by remember { mutableStateOf(false) }
    var lines by remember { mutableStateOf<List<String>?>(null) }
    val list = rememberLazyListState()
    ShownEffect(isRunning) {
        // Once more after the end, for the last lines.
        do {
            val before = lines?.size ?: 0
            val follows = !list.canScrollForward
            lines = try {
                Core.call<DownloadId, List<String>?>("downloads.log", DownloadId(id))
            } catch (error: CoreException) {
                lines
            }
            isLoaded = true
            val count = lines?.size ?: 0
            if (follows && count > before) list.scrollToItem(count - 1)
            delay(LOG_INTERVAL_MS)
        } while (isRunning)
    }
    val shown = lines
    if (shown.isNullOrEmpty()) Text(
        t(if (!isLoaded) "Downloads.Log.Loading" else if (shown == null) "Downloads.Log.Unavailable" else "Downloads.Log.Empty"), Modifier.fillMaxWidth().padding(start = promptInset, top = 28.dp, end = promptInset, bottom = 16.dp), Otx.colors.textSecondary,
        textAlign = TextAlign.Center, style = Otx.type.plain,
    ) else CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        SelectionContainer(Modifier.weight(1f, fill = false)) {
            LazyColumn(Modifier.fillMaxWidth().ftScrollbar(list), list, PaddingValues(start = promptInset, top = 12.dp, end = promptInset)) {
                // Wrapped lines hang below the first one, so that each stays recognizable.
                items(shown) { Text(it, style = Otx.type.caption.copy(fontFamily = FontFamily.Monospace, fontSize = 12.8.sp, lineHeight = 17.9.sp, textIndent = TextIndent(restLine = 15.4.sp))) }
            }
        }
    }
    FtButtonGroup(Modifier.fillMaxWidth().padding(start = promptInset, top = promptButtonGap, end = promptInset), spreads = true) {
        FtButton(t("Copy"), { context.copyLink(shown.orEmpty().joinToString("\n"), t("Downloads.Log.Copied")) }, icon = "copy", enabled = !shown.isNullOrEmpty())
        FtButton(t("Close"), close, icon = "xmark")
    }
}

/** Downloads from an address, or takes in a recording that another tool saved. */
internal fun showAddDownload() = showSheet(t("Downloads.Add Download"), prompt = PromptPlace(480.dp, shrinksTitle = false)) { close ->
    var url by rememberSaveable { mutableStateOf("") }
    // Stays that of the text before while the next one is checked.
    val validUrl by produceState<String?>(null, url) {
        val typed = url
        value = typed.takeIf { it.isNotBlank() && ask<UrlToCheck, Boolean>("downloads.checkUrl", UrlToCheck(it)) == true }
    }
    val isValid = validUrl == url
    fun next() {
        if (validUrl != url) return
        close()
        EffectSheets.show("download", buildJsonObject { put("externalUrl", url.trim()); put("title", url.trim()) })
    }
    Column(Modifier.padding(horizontal = promptInset), Arrangement.spacedBy(20.dp), Alignment.CenterHorizontally) {
        FtTextField(
            url, { url = it }, t("Form Inputs.Video URL"), Modifier.padding(bottom = 20.dp).widthIn(max = 340.dp).fillMaxWidth().outlineBounds(), icon = "link", placeholder = t("Form Inputs.Paste Link"), clearable = true, onSubmit = ::next, maxLength = MAX_URL_LENGTH,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false),
        )
        FtButtonGroup(Modifier.fillMaxWidth(), spreads = true) {
            FtButton(t("Video.Next"), ::next, icon = "arrow-right", tone = Tone.Primary, enabled = isValid)
            FtButton(t("Cancel"), close, icon = "xmark", variant = ButtonVariant.Outlined)
        }
        FtButton(t("Downloads.Saved Twitch VOD.Add"), { close(); showLocalVod() }, Modifier.padding(vertical = 5.dp), icon = "folder-open", variant = ButtonVariant.Text)
        FtButton(t("Downloads.Import From App.Title"), { close(); showImport() }, Modifier.padding(vertical = 5.dp), icon = "file-arrow-down", variant = ButtonVariant.Text)
    }
}

/** A Twitch recording with its chat, which then play together. */
private fun showLocalVod() {
    val page = "vod-${sheets.incrementAndGet()}"
    showSheet(t("Downloads.Saved Twitch VOD.Add"), { act("page.close", PagesInput(listOf(page))) }, PromptPlace(520.dp, shrinksTitle = false)) { close ->
        val state = rememberSlice("downloads.localVod", PageInput(page), LocalVod())
        val scope = rememberCoroutineScope()
        Column(Modifier.align(Alignment.CenterHorizontally).width(minOf(460.dp, Otx.window.width * 0.75f)), Arrangement.spacedBy(16.dp)) {
            Text(t("Downloads.Saved Twitch VOD.Description"), Modifier.fillMaxWidth(), Otx.colors.textSecondary, textAlign = TextAlign.Center, style = Otx.type.plain)
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                for ((kind, file) in listOf("media" to state.media, "chat" to state.chat)) {
                    FilePicker(file, icon = if (kind == "media") "film" else "message", enabled = !state.busy) { act("downloads.localVod.choose", VodFile(page, kind)) }
                }
            }
            state.summary?.let { Text(it, Modifier.fillMaxWidth(), textAlign = TextAlign.Center, style = Otx.type.body.copy(fontWeight = FontWeight.Medium).userText()) }
            FtButtonGroup(Modifier.fillMaxWidth(), spreads = true) {
                FtButton({ scope.launch { if (ask<PageInput, Boolean>("downloads.localVod.add", PageInput(page)) == true) close() } }, tone = Tone.Primary, enabled = state.canAdd) {
                    if (state.busy) FtLoader(LoaderSize.Inline) else FtButtonIcon("plus")
                    Text(t("Downloads.Saved Twitch VOD.Add"))
                }
                FtButton(t("Cancel"), close, icon = "xmark", variant = ButtonVariant.Outlined)
            }
        }
    }
}

@Composable
private fun FilePicker(file: PickedFileState, icon: String, enabled: Boolean, choose: () -> Unit) = Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally) {
    FtButton(file.label, choose, icon = icon, variant = ButtonVariant.Tonal, enabled = enabled)
    file.name?.let { Text(it, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.body.userText()) }
    file.error?.let { Text(it, color = Otx.colors.errorText, textAlign = TextAlign.Center, style = Otx.type.body) }
}

/** The downloads of Seal or YTDLnis, from the backup they export and the folder they saved to. */
private fun showImport() {
    val page = "import-${sheets.incrementAndGet()}"
    showSheet(t("Downloads.Import From App.Title"), { act("page.close", PagesInput(listOf(page))) }, PromptPlace(520.dp, shrinksTitle = false)) { close ->
        val state = rememberSlice("downloads.import", PageInput(page), DownloadImport())
        val scope = rememberCoroutineScope()
        Column(Modifier.align(Alignment.CenterHorizontally).width(minOf(460.dp, Otx.window.width * 0.75f)), Arrangement.spacedBy(16.dp)) {
            Text(t("Downloads.Import From App.Description"), Modifier.fillMaxWidth(), Otx.colors.textSecondary, textAlign = TextAlign.Center, style = Otx.type.plain)
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                FilePicker(state.backup, "file-arrow-down", !state.busy) { act("downloads.import.chooseBackup", PageInput(page)) }
                FilePicker(state.folder, "folder-open", state.canChooseFolder) { act("downloads.import.chooseFolder", PageInput(page)) }
            }
            if (state.summary.isNotEmpty()) Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp)) {
                for (line in state.summary) Text(line, Modifier.fillMaxWidth(), textAlign = TextAlign.Center, style = Otx.type.body)
            }
            FtButtonGroup(Modifier.fillMaxWidth(), spreads = true) {
                FtButton({ scope.launch { if (ask<PageInput, Boolean>("downloads.import.run", PageInput(page)) == true) close() } }, tone = Tone.Primary, enabled = state.canImport) {
                    if (state.busy) FtLoader(LoaderSize.Inline) else FtButtonIcon("plus")
                    Text(t("Settings.Data Settings.Import"))
                }
                FtButton(t("Cancel"), close, icon = "xmark", variant = ButtonVariant.Outlined)
            }
        }
    }
}
