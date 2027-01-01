package org.opentubex.app.player.menu

import android.icu.text.MeasureFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.math.BigDecimal
import java.util.Locale
import kotlin.math.roundToInt
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.opentubex.app.core.Settings
import org.opentubex.app.core.Translations
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.leavesWithArrowKeys
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.captions.CaptionStyle
import org.opentubex.app.player.captions.cssColor
import org.opentubex.app.player.controls.ControlsState
import org.opentubex.app.player.controls.OnVideo
import org.opentubex.app.player.controls.PlayerSurface
import org.opentubex.app.player.controls.Storyboard
import org.opentubex.app.player.controls.formatSeconds
import org.opentubex.app.player.controls.formatZoom
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.model.CaptionTrack
import org.opentubex.app.player.engine.control.SleepMode
import org.opentubex.app.player.engine.source.LegacyFormat
import org.opentubex.app.player.engine.source.PlaybackFormat
import org.opentubex.app.player.engine.tracks.AudioSelectionRules
import org.opentubex.app.player.engine.tracks.AudioStream
import org.opentubex.app.player.engine.tracks.HdrType
import org.opentubex.app.player.engine.tracks.VideoStream
import org.opentubex.app.player.model.PlayerModel
import org.opentubex.app.player.stage.PictureGeometry

/** The pages of the menu behind its entries. */
internal object Submenus {
    /**
     * @param title null for the first page
     * @param action for the header, which moves above the content where the header has no room
     * @param isActionWide the action would run into a title in the middle
     * @param startsAtTop for a list that grows, where others stand in the middle of a menu that covers the picture
     * @param footer below the content, which scrolls above it
     */
    class Page(
        val title: String?, val action: (@Composable () -> Unit)? = null, val isActionWide: Boolean = false, val startsAtTop: Boolean = false, val footer: (@Composable () -> Unit)? = null, val content: @Composable ColumnScope.() -> Unit,
    )

    fun of(id: String, model: PlayerModel, state: PlayerState, storyboard: Storyboard?): Page = when (id) {
        "quality" -> Page(t("Settings.Interface Customizer.Resolution"), CodecPicker(model, state).takeIf { it.codecs.size > 1 }?.let { { it.Switcher() } }, isActionWide = true) { Quality(model, state) }
        "playbackRate" -> Page(t("Settings.Player Settings.Playback Speed")) { Speed(model, state) }
        "captions" -> Page(
            t("Settings.Player Settings.Caption Appearance.Captions"),
            action = if (model.captions.choices.isEmpty()) null else ({ HeaderLink(t("Video.Player.Caption Appearance.Options"), "captionStyle") }),
            footer = { CaptionActions(model) },
        ) { Captions(model) }
        "captionTranslation" -> Page(t("Video.Player.Auto-translate")) { CaptionTranslation(model) }
        "captionSecondary" -> Page(t("Video.Player.Secondary Captions")) { SecondaryCaptions(model) }
        "captionTiming" -> Page(t("Video.Player.Caption Timing.Caption Timing")) { CaptionTiming(model) }
        "captionStyle" -> Page(t("Video.Player.Caption Appearance.Options")) { CaptionStyleMenu(model.controls) }
        in CaptionStyleSetting.IDS -> CaptionStyleSetting.valueOf(id).let { setting -> Page(t("$APPEARANCE.${setting.label}")) { CaptionStyleChoices(setting) } }
        "audioTracks" -> Page(t("Video.Player.Audio Tracks")) { AudioTracks(model, state) }
        "sleepTimer" -> Page(t("Video.Player.Sleep Timer.Sleep Timer")) { SleepTimerMenu(model, state) }
        "seekHistory" -> Page(
            t("Video.Player.Seek History.Seek History"),
            // Removing the video from the watch history can empty the open list.
            action = if (state.seekHistory.listed.isEmpty()) null else ({
                HeaderButton("trash", t("Video.Player.Seek History.Forget")) {
                    model.controls.closeSubmenu()
                    state.videoId?.let { model.controller.forgetSeekHistories(listOf(it)) }
                }
            }),
            isActionWide = true, startsAtTop = true,
        ) { SeekHistoryMenu(model, state, storyboard) }
        "videoZoom" -> Page(t("Video.Player.Zoom.Zoom")) {
            ScaleMenu(t("Video.Player.Zoom.Zoom"), model.options.zoom.coerceAtMost(3f), 1f..3f, 0.05f, PictureGeometry.ZOOM_LEVELS, ::zoomName) { model.setOption("zoom", it) }
        }
        "volumeBoost" -> Page(t("Video.Player.Volume Boost.Volume Boost")) {
            ScaleMenu(t("Video.Player.Volume Boost.Volume Boost"), model.volumeBoost, 1f..2f, 0.05f, listOf(1f, 1.25f, 1.5f, 1.75f, 2f), { if (it == 1f) t("Video.Player.Volume Boost.Off") else formatZoom(it) }, onPick = model::changeVolumeBoost)
        }
        "rotateVideo" -> Page(t("Video.Player.Rotate Video.Rotate Video")) {
            Options { for (degrees in listOf(0, 90, 180, 270)) MenuOption(rotationName(degrees), model.options.rotation == degrees) { model.setOption("rotation", degrees) } }
        }
        else -> Page("") {}
    }
}

// Quality

private val CODEC_NAMES = linkedMapOf("av01" to "AV1", "vp09" to "VP9", "avc1" to "H.264", "hvc1" to "HEVC")

/** The names of streams, which only say what tells them apart, as in QualitySelection.js. [all] are the streams of every codec, [shown] those of one. */
internal fun streamName(stream: VideoStream, all: List<VideoStream>, shown: List<VideoStream>): String = buildString {
    val rate = stream.frameRate.roundToInt()
    append(stream.quality ?: stream.height)
    append('p')
    if (rate > 30 && all.any { it.frameRate.roundToInt() != rate }) append(rate)
    if (stream.hdr == HdrType.HDR) append(" HDR")
    if (stream.hdr == HdrType.DOLBY_VISION) append(" Dolby Vision")
    if (stream.isStereoscopic) append(" 3D")
    val twins = shown.filter { it.id != stream.id && it.height == stream.height && it.hdr == stream.hdr && it.frameRate.roundToInt() == rate }
    if (stream.bitrate > 0 && twins.isNotEmpty() && twins.none { it.bitrate == stream.bitrate }) append(" (${bitrateName(stream.bitrate)})")
}

private fun bitrateName(bitrate: Int) = if (bitrate >= 1_000_000) String.format(Locale.ROOT, "%.1f", bitrate / 1e6).removeSuffix(".0") + " Mbps" else "${bitrate / 1000} Kbps"

/** What the picture that plays is called for short, beside its resolution and on the button of the menu. */
internal fun qualityMark(state: PlayerState): String? = state.quality.current?.takeIf { state.format == PlaybackFormat.DASH }?.let { qualityMark(it.quality ?: it.height) }

private fun qualityMark(height: Int): String? = when {
    height >= 8640 -> "${height}p"
    height >= 4320 -> "8K"
    height >= 2160 -> "4K"
    height >= 1440 -> "2K"
    height >= 1080 -> "HD"
    else -> null
}

/** Which codec the menu lists. It starts with the one that plays, and stays with the one the viewer picked while the menu is open. */
private class CodecPicker(private val model: PlayerModel, state: PlayerState) {
    val playable = if (state.format == PlaybackFormat.LEGACY) emptyList() else state.quality.options.filterNot(VideoStream::isDisabled)
    val codecs = CODEC_NAMES.keys.filter { codec -> playable.any { it.codecFamily == codec } } + playable.map { it.codecFamily }.distinct().filter { it !in CODEC_NAMES }
    val picked = model.controls.listedCodec.takeIf { it in codecs } ?: state.quality.current?.codecFamily?.takeIf { it in codecs } ?: codecs.firstOrNull()

    @Composable
    fun Switcher() = HeaderSwitcher(codecs.map { it to (CODEC_NAMES[it] ?: it.uppercase()) }, picked) { model.controls.listedCodec = it }
}

internal fun legacyName(format: LegacyFormat): String = format.localFileLabel ?: format.qualityLabel ?: format.height?.let { "${it}p" } ?: format.itag?.content.orEmpty()

@Composable
private fun ColumnScope.Quality(model: PlayerModel, state: PlayerState) {
    val quality = state.quality
    if (state.format == PlaybackFormat.LEGACY) {
        Options { for (format in quality.legacyOptions) MenuOption(legacyName(format), format == quality.legacyFormat) { model.controller.pickLegacyFormat(format) } }
        return
    }
    val picker = CodecPicker(model, state)
    // Higher ones first
    val streams = picker.playable.filter { it.codecFamily == picker.picked }.sortedWith(compareByDescending<VideoStream> { it.quality ?: 0 }.thenByDescending { it.frameRate }.thenByDescending { it.bitrate })
        .distinctBy { it.id }
    Options(growsWithText = true) {
        for (stream in streams) MenuOption(streamName(stream, picker.playable, streams), !quality.isAuto && stream.id == quality.current?.id, mark = qualityMark(stream.quality ?: stream.height), isWide = true) { model.controller.pickStream(stream) }
        if (quality.supportsAuto) MenuOption(t("Video.Player.Controls.Auto"), quality.isAuto) { model.controller.pickQuality("auto") }
    }
}

// Speed

@Composable
private fun ColumnScope.Speed(model: PlayerModel, state: PlayerState) {
    val maximum by rememberSetting("maxVideoPlaybackRate", 3f)
    val presets = listOf(0.5f, 1f, 1.25f, 1.5f, 1.75f, 2f, 3f).filter { it <= maximum }
    ScaleMenu(
        t("Settings.Player Settings.Playback Speed"), state.speed, 0.1f..maxOf(maximum, 1f), 0.05f, presets, { String.format(Locale.ROOT, "%.2fx", it) },
        presetName = { formatSeconds(it.toDouble()).let { name -> if ('.' in name) name else "$name.0" } }, fillsRow = true,
    ) { model.pickSpeed(it) }
}

// Audio

private fun audioName(track: AudioStream): String {
    val language = track.label ?: track.language?.let { Locale.forLanguageTag(it).getDisplayName(Locale.forLanguageTag(Translations.catalog.locale)) } ?: "Audio"
    return listOfNotNull(language, when (track.channels) { 6 -> "5.1"; 8 -> "7.1"; else -> null }, "Spatial".takeIf { track.isSpatial }).joinToString(" · ")
}

internal class AudioEntry(val name: String, val isPicked: Boolean, val pick: () -> Unit)

/** The tracks of the streams, and those for which the page changes the streams once the viewer picks one. */
internal fun audioChoices(model: PlayerModel, state: PlayerState): List<AudioEntry> {
    val page = model.page
    val added = page.webAudioTracks.takeIf { state.audioTracks.isNotEmpty() && page.videoId == state.videoId }.orEmpty()
    val pending = page.pendingWebAudioLabel.takeIf { added.isNotEmpty() }
    return state.audioTracks.map { track ->
        // YouTube names the only track of a video once there is another version of it.
        val name = if (track.label == null && added.isNotEmpty()) "Original" else audioName(track)
        AudioEntry(name, pending == null && state.audioTrack?.isSameTrack(track) == true) { model.controller.pickAudio(track) }
    } + added.map { track ->
        AudioEntry(track.label, track.label == pending) {
            WatchSessions.report(model.handle, "audioTrack", buildJsonObject {
                put("label", track.label)
                put("language", AudioSelectionRules.languageToSave(state.audioTracks, track.language))
                put("userSet", true)
            })
        }
    }
}

@Composable
private fun AudioTracks(model: PlayerModel, state: PlayerState) = Options {
    // "English original (Stable Volume)" and "(Voice Boost)" only differ at their end.
    for (track in audioChoices(model, state)) MenuOption(track.name, track.isPicked, maxLines = 3, onPick = track.pick)
}

// Captions

@Composable
private fun Captions(model: PlayerModel) {
    val captions = model.captions
    val translates by rememberSetting("enableCaptionTranslations", false)
    Options {
        for (choice in captions.choices) MenuOption(choice.label, choice.isSame(captions.selected)) { captions.select(choice) }
        // An automatic translation is none of the page's captions until it was picked.
        captions.selected?.takeIf { picked -> captions.choices.none(picked::isSame) }?.let { MenuOption(it.label, true) {} }
        MenuOption(t("Video.Player.Zoom.Off"), captions.selected == null) { captions.select(null) }
        if (translates && captions.translations.isNotEmpty()) MenuOption(t("Video.Player.Auto-translate"), null, opens = "captionTranslation")
        if (captions.offersSecondary) MenuOption(t("Video.Player.Secondary Captions"), null, opens = "captionSecondary")
    }
}

@Composable
private fun CaptionActions(model: PlayerModel) {
    val context = LocalContext.current
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> if (uri != null) model.captions.loadFile(context.contentResolver, uri, model.controls::closeMenu) }
    CaptionAction("folder-open", t("Video.Player.Subtitle File.Load")) {
        // Android takes .ass files for sound
        picker.launch(arrayOf("application/x-subrip", "text/vtt", "text/plain", "application/octet-stream", "text/*", "audio/aac"))
    }
    CaptionAction("clock", t("Video.Player.Caption Timing.Adjust Timing"), Modifier.menuStart("captionTiming")) { model.controls.openSubmenu("captionTiming") }
}

@Composable
private fun CaptionAction(icon: String, label: String, modifier: Modifier = Modifier, onClick: () -> Unit) = LocalMenuLook.current.let { look ->
    IconAction(icon, label, modifier, look.footer, height = look.footerHeight, isCentered = look.isGrid && !look.isPopup, onClick = onClick)
}

/** An icon with its label beside it. */
@Composable
private fun IconAction(
    icon: String, label: String, modifier: Modifier, size: TextUnit, fill: Color = Color.Transparent, enabled: Boolean = true, height: Dp = 48.dp, isCentered: Boolean = true, onClick: () -> Unit,
) = PlayerSurface(label, onClick, modifier.heightIn(min = height).graphicsLayer { alpha = if (enabled) 1f else 0.38f }, corner = LocalMenuLook.current.radius, fill = fill, enabled = enabled) {
        Row(Modifier.then(if (isCentered) Modifier else Modifier.align(Alignment.CenterStart)).padding(horizontal = 12.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            FtIcon(icon, null, Modifier.size(iconSizeFor(size)), OnVideo)
            Text(label, color = OnVideo, style = Otx.type.label.copy(fontSize = size, fontWeight = FontWeight.Normal), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }

@Composable
private fun CaptionTranslation(model: PlayerModel) = Options {
    for (track in model.captions.translations) MenuOption(track.translationName ?: track.label, model.captions.selected?.track?.url == track.url, closes = false) {
        model.captions.translate(track) { model.controls.closeSubmenu("captionTranslation") }
    }
}

@Composable
private fun SecondaryCaptions(model: PlayerModel) = Options {
    val pick = { track: CaptionTrack? -> model.captions.selectSecondary(track) { model.controls.closeSubmenu("captionSecondary") } }
    MenuOption(t("Video.Player.Zoom.Off"), model.captions.secondary == null, closes = false) { pick(null) }
    for (track in model.captions.secondaryChoices) MenuOption(track.label, model.captions.secondary?.url == track.url, closes = false) { pick(track) }
}

@Composable
private fun ColumnScope.CaptionTiming(model: PlayerModel) {
    val captions = model.captions
    val offset = captions.offsetSeconds
    fun change(by: Float) { captions.offsetSeconds = ((captions.offsetSeconds + by) * 1000).roundToInt() / 1000f }
    Column(Modifier.align(Alignment.CenterHorizontally).fillMaxWidth().padding(horizontal = 8.dp), Arrangement.spacedBy(8.dp)) {
        FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            Text(t("Video.Player.Caption Timing.Offset"), color = OnVideo, style = Otx.type.label.copy(fontSize = 13.sp, fontWeight = FontWeight.Normal))
            OffsetField(offset) { captions.offsetSeconds = it }
            IconAction("arrow-rotate-left", t("Video.Player.Caption Timing.Reset"), Modifier, 14.sp, TILE, enabled = offset != 0f) { captions.offsetSeconds = 0f }
        }
        MenuNote(t("Video.Player.Caption Timing.Hint"))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            IconAction("minus", t("Video.Player.Caption Timing.Earlier"), Modifier.weight(1f), 14.sp, TILE) { change(-0.1f) }
            IconAction("plus", t("Video.Player.Caption Timing.Later"), Modifier.weight(1f), 14.sp, TILE) { change(0.1f) }
        }
    }
}

/** Takes any number of seconds, for captions that are far off. */
@Composable
private fun OffsetField(offset: Float, onChange: (Float) -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val isFocused by interactions.collectIsFocusedAsState()
    val shown = BigDecimal(offset.toString()).stripTrailingZeros().toPlainString()
    var typed by remember { mutableStateOf(shown) }
    // The buttons change it as well, but what is being typed stays as it is.
    LaunchedEffect(shown, isFocused) { if (typed.replace(',', '.').toFloatOrNull() != offset || !isFocused) typed = shown }
    val label = t("Video.Player.Caption Timing.Offset")
    val line = if (isFocused || typed.replace(',', '.').toFloatOrNull() == null) Otx.colors.primary else OnVideo.copy(alpha = 0.7f)
    BasicTextField(
        typed,
        {
            typed = it
            it.replace(',', '.').toFloatOrNull()?.takeIf(Float::isFinite)?.let(onChange)
        },
        Modifier.size(90.dp, 48.dp).leavesWithArrowKeys().semantics { contentDescription = label }.background(OnVideo.copy(alpha = 0.08f), RoundedCornerShape(topStart = 4.dp, topEnd = 4.dp)).drawBehind {
            val height = (if (isFocused) 2 else 1).dp.toPx()
            drawRect(line, Offset(0f, size.height - height), Size(size.width, height))
        },
        textStyle = Otx.type.label.copy(fontSize = 13.sp, fontWeight = FontWeight.Normal, color = OnVideo), singleLine = true, interactionSource = interactions, cursorBrush = SolidColor(Otx.colors.primary),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
        decorationBox = { field -> Box(Modifier.padding(horizontal = 12.dp), Alignment.CenterStart) { field() } },
    )
}

/** The parts of the captions' look in the order of the menu, which the settings page changes as well. */
private enum class CaptionStyleSetting(val icon: String, val label: String) {
    FontFamily("captionFont", "Font Family.Font Family"),
    FontColor("captionColor", "Text Color"),
    FontSize("captionSize", "Font Size"),
    BackgroundColor("captionBackground", "Background Color"),
    BackgroundOpacity("captionBackgroundOpacity", "Background Opacity"),
    EdgeStyle("captionEdge", "Edge Style.Edge Style"),
    FontOpacity("captionOpacity", "Text Opacity"),
    Position("captionPosition", "Anchor.Anchor");

    fun valueOf(style: CaptionStyle): String = when (this) {
        FontFamily -> captionFontName(style.fontFamily)
        FontColor -> captionColorName(CaptionStyle.COLORS[style.fontColor] ?: "Default")
        FontSize -> formatZoom(style.fontScaleFactor)
        BackgroundColor -> captionColorName(CaptionStyle.COLORS[style.backgroundColor] ?: "Default")
        BackgroundOpacity -> style.backgroundOpacity?.let(::formatZoom) ?: t("$APPEARANCE.Default")
        EdgeStyle -> captionEdgeName(style.characterEdgeStyle)
        FontOpacity -> style.fontOpacity?.let(::formatZoom) ?: t("$APPEARANCE.Default")
        Position -> captionPositionName(style.positionArea)
    }

    companion object {
        val IDS = entries.map { it.name }
    }
}

@Composable
private fun rememberCaptionStyle(): CaptionStyle {
    val saved by rememberSetting("defaultCaptionSettings", "{}")
    return remember(saved) { CaptionStyle.parse(saved) }
}

private fun saveCaptionStyle(style: CaptionStyle) = Settings.update("defaultCaptionSettings", CaptionStyle.encode(style))

@Composable
private fun CaptionStyleMenu(controls: ControlsState) {
    val style = rememberCaptionStyle()
    Options {
        for (setting in CaptionStyleSetting.entries) MenuTile(MenuItem(setting.name, "player:${setting.icon}", t("$APPEARANCE.${setting.label}"), setting.valueOf(style), opensSubmenu = true)) { controls.openSubmenu(setting.name) }
        MenuTile(MenuItem("reset", "player:reset", t("Video.Player.Caption Timing.Reset"))) { saveCaptionStyle(CaptionStyle()) }
    }
}

@Composable
private fun ColumnScope.CaptionStyleChoices(setting: CaptionStyleSetting) {
    val style = rememberCaptionStyle()
    val label = t("$APPEARANCE.${setting.label}")
    @Composable
    fun <T> Choices(choices: Iterable<T>, picked: T, name: (T) -> String, swatch: (T) -> Color? = { null }, save: (T) -> CaptionStyle) =
        Options { for (choice in choices) MenuOption(name(choice), choice == picked, swatch = swatch(choice)) { saveCaptionStyle(save(choice)) } }
    fun colorName(color: String) = captionColorName(CaptionStyle.COLORS.getValue(color))
    fun colorOf(color: String) = color.takeIf(String::isNotEmpty)?.let { cssColor(it, Color.White) }
    when (setting) {
        CaptionStyleSetting.FontFamily -> Choices(CaptionStyle.FONT_FAMILIES, style.fontFamily, ::captionFontName) { style.copy(fontFamily = it) }
        CaptionStyleSetting.FontColor -> Choices(CaptionStyle.COLORS.keys, style.fontColor, ::colorName, ::colorOf) { style.copy(fontColor = it) }
        CaptionStyleSetting.FontSize -> ScaleMenu(label, style.fontScaleFactor, CaptionStyle.SCALE, CaptionStyle.STEP, listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 1.75f, 2f, 2.5f, 3f, 3.5f, 4f), ::formatZoom) { saveCaptionStyle(style.copy(fontScaleFactor = it)) }
        CaptionStyleSetting.BackgroundColor -> Choices(CaptionStyle.COLORS.keys, style.backgroundColor, ::colorName, ::colorOf) { style.copy(backgroundColor = it) }
        CaptionStyleSetting.BackgroundOpacity -> ScaleMenu(
            label, style.shownBackgroundOpacity, 0f..1f, 0.05f, listOf(0f, 0.25f, 0.5f, 0.75f, 1f), ::formatZoom, picked = style.backgroundOpacity, resetName = t("$APPEARANCE.Default"),
            onReset = { saveCaptionStyle(style.copy(backgroundOpacity = null)) },
        ) { saveCaptionStyle(style.copy(backgroundOpacity = it)) }
        CaptionStyleSetting.EdgeStyle -> Choices(CaptionStyle.EDGES, style.characterEdgeStyle, ::captionEdgeName) { style.copy(characterEdgeStyle = it) }
        CaptionStyleSetting.FontOpacity -> Choices(CaptionStyle.FONT_OPACITIES, style.fontOpacity, { it?.let(::formatZoom) ?: t("$APPEARANCE.Default") }) { style.copy(fontOpacity = it) }
        CaptionStyleSetting.Position -> Choices(CaptionStyle.POSITIONS, style.positionArea, ::captionPositionName) { style.copy(positionArea = it) }
    }
}

private const val APPEARANCE = "Settings.Player Settings.Caption Appearance"
private fun captionColorName(name: String) = t(if (name == "Default") "$APPEARANCE.Default" else "$APPEARANCE.Colors.$name")
private fun captionFontName(name: String) = when (name) {
    "MONOSPACED_SERIF" -> t("$APPEARANCE.Font Family.Monospaced Serif")
    "PROPORTIONAL_SERIF" -> t("$APPEARANCE.Font Family.Proportional Serif")
    "MONOSPACED_SANS_SERIF" -> t("$APPEARANCE.Font Family.Monospaced Sans-Serif")
    "PROPORTIONAL_SANS_SERIF" -> t("$APPEARANCE.Font Family.Proportional Sans-Serif")
    else -> t("$APPEARANCE.Default")
}
private fun captionEdgeName(name: String) = if (name == CaptionStyle.DEFAULT) t("$APPEARANCE.Default") else t("$APPEARANCE.Edge Style." + titled(name))
private fun captionPositionName(name: String) = if (name == CaptionStyle.DEFAULT) t("$APPEARANCE.Default") else t("$APPEARANCE.Anchor." + titled(name))
private fun titled(name: String) = name.split('_').joinToString(" ") { it.lowercase().replaceFirstChar(Char::uppercase) }

// Sleep timer

@Composable
private fun ColumnScope.SleepTimerMenu(model: PlayerModel, state: PlayerState) {
    val controller = model.controller
    val mode = state.sleepTimer.mode
    val minutes = (mode as? SleepMode.Duration)?.minutes
    // The usual lengths are short, so that more of them fit into a row.
    val locale = Translations.catalog.locale
    val short = remember(locale) { MeasureFormat.getInstance(Locale.forLanguageTag(locale), MeasureFormat.FormatWidth.SHORT) }
    ScaleMenu(
        t("Video.Player.Sleep Timer.Sleep Timer"), (minutes ?: 5).toFloat(), 5f..120f, 5f, listOf(5f, 10f, 15f, 20f, 30f, 45f, 60f, 90f), { t("Video.Player.Sleep Timer.Minutes", "minutes" to it.roundToInt()) },
        presetName = { short.format(Measure(it.roundToInt(), MeasureUnit.MINUTE)) }, picked = minutes?.toFloat(), canDecrease = minutes != 5,
    ) { controller.startSleepTimer(SleepMode.Duration(it.roundToInt())) }
    Options {
        val videoId = state.videoId.orEmpty()
        if (!state.isLive) MenuOption(t("Video.Player.Sleep Timer.End of video"), mode is SleepMode.EndOfVideo) { controller.startSleepTimer(SleepMode.EndOfVideo(videoId)) }
        val chapter = model.chapters.getOrNull(model.currentChapter)
        if (chapter != null) MenuOption(t("Video.Player.Sleep Timer.End of current chapter"), mode is SleepMode.EndOfChapter) {
            val end = chapter.endSeconds ?: model.chapters.getOrNull(model.currentChapter + 1)?.startSeconds ?: state.durationSeconds ?: return@MenuOption
            controller.startSleepTimer(SleepMode.EndOfChapter(videoId, end))
        }
        if (mode != null) MenuOption(t("Video.Player.Sleep Timer.Cancel timer"), null) { controller.cancelSleepTimer() }
    }
}
