package org.opentubex.app.items

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.opentubex.app.CoreHostActivity
import org.opentubex.app.core.Core
import org.opentubex.app.items.sheets.showAddToPlaylists
import org.opentubex.app.items.sheets.showCreatePlaylist
import org.opentubex.app.items.sheets.showGroupsPrompt
import org.opentubex.app.model.AddToPlaylistsInput
import org.opentubex.app.model.CorePrompt
import org.opentubex.app.model.PickedFile
import org.opentubex.app.model.PromptAnswer
import org.opentubex.app.shell.HostedOverlays
import org.opentubex.app.shell.PromptButton
import org.opentubex.app.shell.overlays.OverlayLayer
import org.opentubex.app.shell.overlays.ShellOverlays

/**
 * Shows what shared code waits for: questions, prompts, and files that the user
 * picks. Every prompt gets an answer, also when something else closes it, as
 * nothing else goes on until then.
 */
internal object CorePrompts {
    private var shown: Shown? = null

    private class Shown(val prompt: CorePrompt, val layer: OverlayLayer?)

    fun start(context: Context) {
        // The shell announces these two. Their videos stay in the core, where `playlists.add` finds them with `prompt = true`.
        HostedOverlays.register("addToPlaylist") { close ->
            HostedSheet { showAddToPlaylists(AddToPlaylistsInput(page = "", prompt = true), close) }
        }
        HostedOverlays.register("createPlaylist") { close ->
            HostedSheet { showCreatePlaylist(answersPrompt = true, onClosed = close) }
        }
        val application = context.applicationContext
        Core.scope.launch(Dispatchers.Main) {
            Core.sliceRaw("prompt.current").collect { value ->
                val prompt = if (value is JsonNull) null else try {
                    Core.json.decodeFromJsonElement(CorePrompt.serializer(), value)
                } catch (error: IllegalArgumentException) {
                    Log.e("Items", "Not a prompt: $value", error)
                    null
                }
                show(application, prompt)
            }
        }
    }

    private fun show(context: Context, prompt: CorePrompt?) {
        val before = shown
        if (before?.prompt == prompt) return
        shown = null
        before?.layer?.close()
        if (prompt == null) return
        val layer = when (prompt) {
            is CorePrompt.Confirm -> confirm(prompt)
            is CorePrompt.Groups -> showGroups(prompt)
            is CorePrompt.Download -> {
                EffectSheets.show("download", buildJsonObject {
                    prompt.videoId?.let { put("videoId", it) }
                    prompt.externalUrl?.let { put("externalUrl", it) }
                    put("title", prompt.title)
                    prompt.thumbnail?.let { put("thumbnail", it) }
                }) { answer(prompt, PromptAnswer("download", prompt.id)) }
                null
            }
            is CorePrompt.Files -> {
                pick(context, prompt)
                null
            }
        }
        shown = Shown(prompt, layer)
    }

    private fun answer(prompt: CorePrompt, answer: PromptAnswer) {
        // Another prompt took its place, which this must not answer.
        if (shown?.prompt.let { it != null && it != prompt }) return
        Core.launch("prompt.answer", answer)
    }

    private fun confirm(prompt: CorePrompt.Confirm): OverlayLayer {
        fun end(confirmed: Boolean) = answer(prompt, PromptAnswer("confirm", prompt.id, confirmed))
        ShellOverlays.prompt(
            title = prompt.title,
            message = prompt.message,
            buttons = listOf(PromptButton(prompt.confirm, "check", primary = true) { end(true) }, PromptButton(prompt.cancel, "xmark") { end(false) }),
            onDismiss = { end(false) },
        )
        return ShellOverlays.layers.last()
    }

    /** Offers the groups for channels that were just subscribed to. */
    private fun showGroups(prompt: CorePrompt.Groups) = showGroupsPrompt(prompt.channelIds, prompt.title) { answer(prompt, PromptAnswer("groups", prompt.id)) }

    /** Opens the system's picker over the app's activity. */
    private fun pick(context: Context, prompt: CorePrompt.Files) {
        fun end(files: List<PickedFile>) = answer(prompt, PromptAnswer("files", prompt.id, files = files))
        val activity = CoreHostActivity.shown ?: return end(emptyList())
        val types = prompt.mimeTypes.ifEmpty { listOf("*/*") }.toTypedArray()
        val single = ActivityResultContracts.OpenDocument()
        val several = ActivityResultContracts.OpenMultipleDocuments()
        val intent: Intent = if (prompt.multiple) several.createIntent(context, types) else single.createIntent(context, types)
        activity.startForResult(intent) { code, data ->
            val uris = if (code != Activity.RESULT_OK) emptyList() else if (prompt.multiple) several.parseResult(code, data) else listOfNotNull(single.parseResult(code, data))
            Core.scope.launch { end(uris.map { PickedFile(it.toString(), nameOf(context, it)) }) }
        }
    }

    private suspend fun nameOf(context: Context, uri: Uri): String = withContext(Dispatchers.IO) {
        runCatching {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
        }.getOrNull() ?: uri.lastPathSegment?.substringAfterLast('/') ?: "file"
    }
}

/** A sheet for as long as this is shown. Closing the sheet tells whoever shows this. */
@Composable
internal fun HostedSheet(open: () -> OverlayLayer) = DisposableEffect(Unit) {
    val layer = open()
    onDispose { layer.close() }
}
