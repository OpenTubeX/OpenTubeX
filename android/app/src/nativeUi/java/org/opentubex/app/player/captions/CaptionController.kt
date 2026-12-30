package org.opentubex.app.player.captions

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import androidx.annotation.OptIn
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.media3.common.util.UnstableApi
import java.io.IOException
import java.nio.charset.CodingErrorAction
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.Settings
import org.opentubex.app.core.Translations
import org.opentubex.app.core.t
import org.opentubex.app.player.engine.PlayerController
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.engine.sabr.CaptionCue
import org.opentubex.app.player.engine.sabr.SabrFormatId
import org.opentubex.app.player.engine.source.SabrManifest
import org.opentubex.app.player.engine.tracks.TextStream
import org.opentubex.app.player.model.CaptionTrack
import org.opentubex.app.player.model.MediaExtras
import org.opentubex.app.shell.Toast
import org.opentubex.app.shell.overlays.ShellOverlays

/** Captions that can show, from the page, a file or the stream itself. */
@Stable
class CaptionChoice(
    val label: String,
    val language: String,
    /** The page's captions, null for those of a file or the stream. */
    val track: CaptionTrack? = null,
    /** The ID of a text track of the player. */
    val streamId: String? = null,
    val sabrFormat: SabrFormatId? = null,
    internal val cues: CueList? = null,
) {
    fun isSame(other: CaptionChoice?) = other != null && other.label == label && other.language == language && other.streamId == streamId
}

/** Which captions of a video show, and their text. */
@Stable
class CaptionController internal constructor(
    private val scope: CoroutineScope,
    /** Null while the player has the video of another page. */
    private val controller: () -> PlayerController?,
    /** The captions were turned on or off, by the viewer or by themselves. */
    private val onChange: (isOn: Boolean, byViewer: Boolean) -> Unit,
) {
    var choices: List<CaptionChoice> by mutableStateOf(emptyList())
        private set
    var translations: List<CaptionTrack> by mutableStateOf(emptyList())
        private set
    var selected: CaptionChoice? by mutableStateOf(null)
        private set
    var secondary: CaptionTrack? by mutableStateOf(null)
        private set

    var cues: CueList by mutableStateOf(CueList.EMPTY)
        private set
    var secondaryCues: CueList by mutableStateOf(CueList.EMPTY)
        private set
    /** Live captions count on the timeline of the stream instead of the position. */
    var usesMediaTime: Boolean by mutableStateOf(false)
        private set

    /** How many seconds later the captions show, for this video. */
    var offsetSeconds: Float by mutableFloatStateOf(0f)

    private var media = MediaExtras()
    private var isLive = false
    private var preferred: Int? = null
    private var local: List<CaptionChoice> = emptyList()
    private var stream: List<CaptionChoice> = emptyList()
    /** The manifest that [liveFormats] is from. It is long, and the player reports often. */
    private var liveManifest: String? = null
    private var liveFormats: List<SabrManifest.LiveCaption> = emptyList()
    private var hasStarted = false
    private var last: CaptionChoice? = null
    private var loading: Job? = null
    private var translating: Job? = null
    private var secondaryLoading: Job? = null
    private var importing: Job? = null

    /** Another video plays, which starts with its own captions. */
    fun reset() {
        loading?.cancel()
        translating?.cancel()
        secondaryLoading?.cancel()
        importing?.cancel()
        media = MediaExtras()
        local = emptyList()
        stream = emptyList()
        choices = emptyList()
        translations = emptyList()
        selected = null
        secondary = null
        last = null
        cues = CueList.EMPTY
        secondaryCues = CueList.EMPTY
        offsetSeconds = 0f
        hasStarted = false
        usesMediaTime = false
    }

    /** The page knows the captions of the video, or more of them. */
    internal fun setMedia(next: MediaExtras) {
        if (next.captions == media.captions && next.captionTranslations == media.captionTranslations && next.captionIndex == media.captionIndex) return
        media = next
        preferred = next.preferredCaptionIndex
        translations = next.captionTranslations
        listChoices()
        val index = next.captionIndex
        if (!hasStarted && next.captions.isNotEmpty()) {
            hasStarted = true
            choices.firstOrNull { it.track != null && it.track == next.captions.getOrNull(index ?: -1) }?.let { select(it, byViewer = false) }
        }
    }

    /** The player knows the text tracks of its stream. */
    internal fun setStream(state: PlayerState) {
        isLive = state.isLive
        val manifest = state.source?.takeIf { it.isSabr && it.isLive }?.manifestSrc
        if (manifest != liveManifest) {
            liveManifest = manifest
            liveFormats = manifest?.let { runCatching { SabrManifest.parse(it).liveCaptions }.getOrNull() }.orEmpty()
        }
        val live = liveFormats.map { CaptionChoice(it.label ?: it.language.orEmpty(), it.language.orEmpty(), streamId = "sabr-${it.id}", sabrFormat = it.id) }
        // The page reads the captions of local files itself, also for the transcript
        val streams = if (media.captions.any { it.url.startsWith(LOCAL_CAPTION_PREFIX) }) state.textTracks.filterNot(TextStream::isMatroska) else state.textTracks
        val next = live + streams.map { CaptionChoice(it.label ?: it.language?.let(::languageName) ?: it.id, it.language.orEmpty(), streamId = it.id) }
        if (next.size == stream.size && next.zip(stream).all { (a, b) -> a.isSame(b) }) return
        stream = next
        listChoices()
    }

    private fun listChoices() {
        choices = media.captions.map { CaptionChoice(it.label, it.language, track = it) } + stream + local
    }

    /** The picked captions as an index of the page's list, for a player that replaces this one. */
    internal val handoffIndex: Int? get() = selected?.track?.let(media.captions::indexOf)?.takeIf { it >= 0 }

    fun toggle() {
        if (selected != null) return select(null)
        val again = last?.takeIf { previous -> choices.any(previous::isSame) }
        select(again ?: choices.getOrNull(preferred ?: 0) ?: choices.firstOrNull() ?: return, remembers = false)
    }

    /** @param remembers whether an automatic translation also shows for the next videos */
    fun select(choice: CaptionChoice?, byViewer: Boolean = true, remembers: Boolean = byViewer) = select(choice, byViewer, remembers, loaded = null)

    /** @param loaded the text of the page's captions, where it is there already */
    private fun select(choice: CaptionChoice?, byViewer: Boolean, remembers: Boolean, loaded: CueList?) {
        loading?.cancel()
        translating?.cancel()
        hasStarted = true
        selected = choice
        cues = CueList.EMPTY
        usesMediaTime = false
        controller()?.showTextTrack(choice?.streamId?.takeIf { choice.sabrFormat == null })
        if (choice == null) {
            onChange(false, byViewer)
            return
        }
        last = choice
        if (remembers) rememberTranslation(choice.track)
        onChange(true, byViewer)
        restoreSecondary()
        val track = choice.track
        when {
            choice.cues != null -> cues = choice.cues
            loaded != null -> cues = loaded
            choice.sabrFormat != null -> followLive(choice.sabrFormat)
            track != null -> load(choice, track, byViewer)
        }
    }

    private fun load(choice: CaptionChoice, track: CaptionTrack, byViewer: Boolean) {
        loading = scope.launch {
            val loaded = loadText(track, byViewer) ?: return@launch
            if (loaded.untranslated) {
                // The translation needs a model that nobody confirmed to download, so the original shows.
                media.captions.getOrNull(loaded.originalIndex ?: -1)?.let { original ->
                    choices.firstOrNull { it.track == original }?.let { select(it, byViewer = false) }
                }
            } else cues = CueList(loaded.cues)
        }
    }

    /** Returns null after a failure, which the viewer hears about if they picked the captions. */
    private suspend fun loadText(track: CaptionTrack, byViewer: Boolean): Loaded? = try {
        Core.call<LoadInput, Loaded>("captions.load", LoadInput(track.url, automatic = !byViewer, tracks = media.captions.map { Url(it.url) }))
    } catch (error: CoreException) {
        Log.w(TAG, "The captions ${track.label} cannot be loaded", error)
        if (byViewer) ShellOverlays.toast(Toast(error.message.orEmpty(), "circle-exclamation"))
        null
    }

    private fun followLive(format: SabrFormatId) {
        val flow = controller()?.sabrCaptions(format) ?: return
        usesMediaTime = true
        loading = scope.launch { flow.collect { list -> cues = CueList(list.map(CaptionCue::toCue)) } }
    }

    /**
     * Shows the automatic translation into another language, in place of an earlier one. What showed before
     * stays until it is there, which it never is if it fails or the viewer picks something else meanwhile.
     */
    fun translate(track: CaptionTrack, onShown: () -> Unit) {
        val known = choices.firstOrNull { it.track?.url == track.url }
        translating?.cancel()
        translating = scope.launch {
            val loaded = loadText(track, byViewer = true)?.takeUnless(Loaded::untranslated) ?: return@launch
            translating = null
            select(known ?: CaptionChoice(track.label, track.language, track = track.copy(isAutotranslated = true)), byViewer = true, remembers = true, CueList(loaded.cues))
            onShown()
        }
    }

    /** Any other captions make later videos start with their own again. */
    private fun rememberTranslation(track: CaptionTrack?) {
        val language = track?.takeIf { it.isAutotranslated }?.language.orEmpty()
        if (language != Settings.get("autoTranslatedCaptionLocale", "")) Settings.update("autoTranslatedCaptionLocale", language)
    }

    // A second language at the opposite end of the picture

    /** What can show beside the picked captions. */
    val secondaryChoices: List<CaptionTrack> get() = if (isLive) emptyList() else media.captions.filterNot { it.label == selected?.label && it.language == selected?.language }

    /** One that was picked before always needs a way to turn it off. Without others, two choices make sense. */
    val offersSecondary: Boolean get() = !isLive && media.captions.isNotEmpty() && (secondary != null || if (selected == null) media.captions.size > 1 else secondaryChoices.isNotEmpty())

    fun selectSecondary(track: CaptionTrack?, byViewer: Boolean = true, onShown: () -> Unit = {}) {
        secondaryLoading?.cancel()
        secondary = track
        secondaryCues = CueList.EMPTY
        val language = track?.language.orEmpty()
        if (byViewer && language != Settings.get("secondaryCaptionLocale", "")) Settings.update("secondaryCaptionLocale", language)
        if (track == null) return onShown()
        secondaryLoading = scope.launch {
            try {
                val loaded = Core.call<LoadInput, Loaded>("captions.load", LoadInput(track.url, automatic = !byViewer, tracks = emptyList()))
                if (loaded.untranslated) secondary = null
                else {
                    secondaryCues = CueList(loaded.cues)
                    onShown()
                }
            } catch (error: CoreException) {
                Log.w(TAG, "The second captions cannot be loaded", error)
                secondary = null
                if (byViewer) ShellOverlays.toast(Toast(error.message.orEmpty(), "circle-exclamation"))
            }
        }
    }

    private fun restoreSecondary() {
        val language = Settings.get("secondaryCaptionLocale", "").ifEmpty { return }
        val current = secondary
        if (current != null && current in secondaryChoices) return
        val base = language.substringBefore('-')
        val match = secondaryChoices.firstOrNull { it.language == language } ?: secondaryChoices.firstOrNull { it.language.substringBefore('-') == base }
        if (match != null || current != null) selectSecondary(match, byViewer = false)
    }

    // Files

    /** Shows the subtitles of a file, which never leaves the device. */
    fun loadFile(resolver: ContentResolver, uri: Uri, onLoaded: () -> Unit) {
        importing?.cancel()
        importing = scope.launch {
            try {
                val (name, text) = withContext(Dispatchers.IO) { fileName(resolver, uri) to readText(resolver, uri) }
                val file = Core.call<FileInput, FileCaptions>("captions.readFile", FileInput(name, text, choices.map(CaptionChoice::label)))
                val choice = CaptionChoice(file.label, file.language, cues = CueList(file.cues))
                local = local + choice
                listChoices()
                select(choice)
                onLoaded()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                Log.w(TAG, "The subtitle file cannot be read", error)
                ShellOverlays.toast(Toast(t("Video.Player.Subtitle File.Error"), "circle-exclamation"))
            }
        }
    }

    private fun fileName(resolver: ContentResolver, uri: Uri): String =
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null } ?: uri.lastPathSegment ?: "subtitles.srt"

    private fun readText(resolver: ContentResolver, uri: Uri): String {
        val bytes = resolver.openInputStream(uri)?.use { stream -> stream.readNBytesCompat(MAX_FILE_BYTES) } ?: throw IOException("The file is gone")
        // Like decodeLocalCaption in localCaptions.js: a mark tells UTF-16, and old files are often in the encoding of Windows.
        if (bytes.size >= 2 && (bytes[0].toInt() to bytes[1].toInt()).let { it == (-1 to -2) || it == (-2 to -1) }) return String(bytes, Charsets.UTF_16)
        val decoder = Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
        return runCatching { decoder.decode(java.nio.ByteBuffer.wrap(bytes)).toString() }.getOrElse { String(bytes, charset("windows-1252")) }
    }

    private fun java.io.InputStream.readNBytesCompat(limit: Int): ByteArray {
        val output = java.io.ByteArrayOutputStream()
        val buffer = ByteArray(16 * 1024)
        while (true) {
            val count = read(buffer)
            if (count < 0) return output.toByteArray()
            output.write(buffer, 0, count)
            if (output.size() > limit) throw IOException("The file is too large for subtitles")
        }
    }

    @Serializable private class Url(val url: String)
    @Serializable private class LoadInput(val url: String, val automatic: Boolean, val tracks: List<Url>)
    @Serializable private class Loaded(val cues: List<Cue> = emptyList(), val untranslated: Boolean = false, val originalIndex: Int? = null)
    @Serializable private class FileInput(val fileName: String, val text: String, val usedLabels: List<String>)
    @Serializable private class FileCaptions(val label: String, val language: String = "", val cues: List<Cue> = emptyList())

    private companion object {
        const val TAG = "OpenTubeXCaptions"
        const val MAX_FILE_BYTES = 8 * 1024 * 1024
    }
}

private fun CaptionCue.toCue() = Cue(startMs / 1000.0, endMs / 1000.0, listOf(Span(text.replace(Regex("<[^>]*>"), ""))))

/** Captions that are part of a stream arrive from the player as they play, already as what shows right now. */
@OptIn(UnstableApi::class)
internal fun androidx.media3.common.text.CueGroup.toCues(): List<Cue> = cues.mapNotNull { cue ->
    val text = cue.text?.toString()?.trim()?.ifEmpty { null } ?: return@mapNotNull null
    val hasLine = cue.lineType == androidx.media3.common.text.Cue.LINE_TYPE_FRACTION && cue.line in 0f..1f
    val endsAtLine = hasLine && cue.lineAnchor == androidx.media3.common.text.Cue.ANCHOR_TYPE_END
    val line = cue.line * 100
    // At an edge, there is still room for the text
    val room = minOf(100f, 5f + text.lines().size * 5.33f)
    Cue(
        0.0, Double.MAX_VALUE, listOf(Span(text)),
        region = when {
            !hasLine -> Cue.Region()
            endsAtLine -> Cue.Region(height = maxOf(room, line))
            else -> minOf(100 - room, line).let { top -> Cue.Region(top = top, height = 100 - top) }
        },
        vertical = if (hasLine && !endsAtLine) Cue.Vertical.Top else Cue.Vertical.Bottom,
    )
}

/** See addLocalCaption in src/renderer/helpers/player/localCaptions.js. */
private const val LOCAL_CAPTION_PREFIX = "local-caption:"

private fun languageName(tag: String): String = Locale.forLanguageTag(Translations.catalog.locale).let { Locale.forLanguageTag(tag).getDisplayName(it) }
