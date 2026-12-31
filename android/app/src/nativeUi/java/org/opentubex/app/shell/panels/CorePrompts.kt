package org.opentubex.app.shell.panels

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.opentubex.app.BuildConfig
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.Otx
import org.opentubex.app.design.SelectionContainer
import org.opentubex.app.design.Tone
import org.opentubex.app.items.EffectSheets
import org.opentubex.app.shell.LinkInput
import org.opentubex.app.shell.PromptButton
import org.opentubex.app.shell.SharedLink
import org.opentubex.app.shell.SharedVideoInput
import org.opentubex.app.shell.TextInput
import org.opentubex.app.shell.ValueInput
import org.opentubex.app.shell.WellbeingState
import org.opentubex.app.shell.overlays.OverlayLayer
import org.opentubex.app.shell.overlays.ShellOverlays

/** Shows the watch time limits, breaks and bedtime that the core reminds of. */
@Composable
internal fun WellbeingPrompts(state: WellbeingState) {
    val prompt = state.prompt
    LaunchedEffect(prompt?.title) {
        prompt ?: return@LaunchedEffect
        fun answer(value: String?) = Core.launch("shell.answerWellbeing", ValueInput(value))
        ShellOverlays.prompt(
            title = prompt.title,
            message = prompt.message,
            buttons = prompt.options.mapIndexed { index, option -> PromptButton(option.label, option.icon, primary = index == 0) { answer(option.value) } },
            onDismiss = { answer(null) },
        )
        val layer = ShellOverlays.layers.last()
        try {
            awaitCancellation()
        } finally {
            layer.close()
        }
    }
}

/** The question about the last link that another app shared. */
private var sharedLink: OverlayLayer? = null

/** Handles text that another app shared. A YouTube link asks what to do with it, and other media opens at once. */
internal suspend fun handleSharedText(text: String) {
    val link = try {
        Core.call<TextInput, SharedLink?>("shell.sharedText", TextInput(text))
    } catch (error: CoreException) {
        ShellOverlays.toast(error.message.orEmpty(), "circle-exclamation")
        null
    }
    // The user went on to something else than the link before.
    sharedLink?.close()
    sharedLink = null
    if (link == null) return
    lateinit var close: () -> Unit
    ShellOverlays.prompt(t("Share.Shared YouTube Link"), buttons = emptyList()) { SharedLinkActions(link, close) }
    close = ShellOverlays.layers.last().also { sharedLink = it }::close
}

@Composable
private fun ColumnScope.SharedLinkActions(link: SharedLink, close: () -> Unit) {
    val scope = rememberCoroutineScope()
    var isLoading by remember { mutableStateOf(false) }
    var hasFailed by remember { mutableStateOf(false) }
    val isVideo = link.videoId.isNotEmpty()
    fun add(action: String) {
        if (isLoading) return
        isLoading = true
        hasFailed = false
        scope.launch {
            try {
                Core.call<SharedVideoInput, JsonElement>("shell.addSharedVideo", SharedVideoInput(link.videoId, action))
                close()
            } catch (error: CoreException) {
                hasFailed = true
            }
            isLoading = false
        }
    }
    Column(Modifier.align(Alignment.CenterHorizontally).widthIn(max = 360.dp).fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
        SelectionContainer { Text(link.url, Modifier.fillMaxWidth().padding(bottom = 8.dp), style = Otx.type.body, textAlign = TextAlign.Center) }
        LinkAction(if (isVideo) t("Share.Open in Player") else t("Share.Open Link"), "play", !isLoading, tone = Tone.Primary) {
            close()
            Core.launch("shell.openLink", LinkInput(link.url, tabId = null))
        }
        if (isVideo) {
            LinkAction(t("User Playlists.Add to Playlist"), "playlist-add", !isLoading) { add("playlist") }
            LinkAction(t("Video.Add to Queue"), "add-to-queue", !isLoading) { add("queue") }
            if (BuildConfig.BUNDLES_YT_DLP && Settings.get("enableDownloads", true)) LinkAction(t("Downloads.Download"), "download", !isLoading) {
                close()
                EffectSheets.show("download", buildJsonObject {
                    put("videoId", link.videoId)
                    put("title", link.url)
                })
            }
        }
        if (isLoading) Text(t("Share.Loading Video Information"), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = Otx.type.body)
        if (hasFailed) Text(t("Share.Video Information Failed"), Modifier.semantics { liveRegion = LiveRegionMode.Assertive }, style = Otx.type.body, color = Otx.colors.errorText)
        LinkAction(t("Cancel"), "xmark", variant = ButtonVariant.Outlined, onClick = close)
    }
}

@Composable
private fun LinkAction(label: String, icon: String, enabled: Boolean = true, variant: ButtonVariant = ButtonVariant.Tonal, tone: Tone = Tone.Accent, onClick: () -> Unit) =
    FtButton(label, onClick, Modifier.fillMaxWidth(), icon, variant, tone, enabled = enabled)
