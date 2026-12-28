package org.opentubex.app.player.overlays

import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.PointerIcon
import androidx.compose.ui.input.pointer.pointerHoverIcon
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.coerceIn
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.analytics.AnalyticsListener
import java.util.Locale
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import org.opentubex.app.core.t
import org.opentubex.app.core.tCount
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.ShownEffect
import org.opentubex.app.design.cardBackground
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.tabular
import org.opentubex.app.design.userText
import org.opentubex.app.items.SubscribeButton
import org.opentubex.app.items.cards.ItemImage
import org.opentubex.app.items.cards.clickableLink
import org.opentubex.app.items.pageLink
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.player.controls.OnVideo
import org.opentubex.app.player.controls.PlayerSurface
import org.opentubex.app.player.controls.formatExactTime
import org.opentubex.app.player.controls.formatTime
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.engine.control.AbRange
import org.opentubex.app.player.model.Annotation
import org.opentubex.app.player.model.PlayerModel
import org.opentubex.app.shell.ShellActions

/** The creator's cards on the end of the video, placed on the picture. */
@Composable
internal fun Annotations(model: PlayerModel, picture: Rect, onOpen: (route: String, title: String) -> Unit, modifier: Modifier = Modifier) {
    val all = model.media.annotations
    if (all.isEmpty() || picture.isEmpty) return
    val shown by remember(model, all) {
        derivedStateOf {
            val position = model.seeking.position
            all.filter { position >= it.startTime && position < it.endTime }
        }
    }
    if (shown.isEmpty()) return
    val density = LocalDensity.current
    val scale = with(density) { picture.width.toDp() }
    BoxWithConstraints(modifier.fillMaxSize()) {
        if (model.showsAnnotations) for (annotation in shown) key(annotation.id) {
            val width = with(density) { (picture.width * annotation.width).toDp() }
            Box(
                Modifier.offset { IntOffset((picture.left + picture.width * annotation.left).roundToInt(), (picture.top + picture.height * annotation.top).roundToInt()) }
                    // The border is around it.
                    .size(width + 2.dp, width / annotation.aspectRatio + 2.dp)
                    // Before the offset, it would take the touches at the corner of the player.
                    .pointerHoverIcon(PointerIcon.Default),
            ) { AnnotationCard(annotation, scale) { onOpen(annotation.route, annotation.title) } }
        }
        val label = t(if (model.showsAnnotations) "Video.Player.Hide Annotations" else "Video.Player.Show Annotations")
        val font = (maxWidth * 0.013f).coerceIn(10.dp, 14.dp).value.sp
        // Around the button itself is room to touch it.
        val margin = PaddingValues(start = 8.dp, top = maxOf(8.dp, maxHeight * 0.015f), end = maxOf(8.dp, maxWidth * 0.015f), bottom = 16.dp)
        PlayerSurface(label, { model.showsAnnotations = !model.showsAnnotations }, Modifier.align(Alignment.TopEnd), corner = 3.dp) {
            Row(
                Modifier.padding(margin).clip(RoundedCornerShape(3.dp * Otx.shapes.roundness)).background(Color.Black.copy(alpha = 0.72f)).padding(horizontal = 8.dp, vertical = 5.dp),
                Arrangement.spacedBy(5.dp), Alignment.CenterVertically,
            ) {
                FtIcon(if (model.showsAnnotations) "eye-slash" else "eye", null, Modifier.size(iconSizeFor(font)), OnVideo)
                Text(t(if (model.showsAnnotations) "Video.Player.Hide" else "Video.Player.Show"), color = OnVideo, style = Otx.type.plainSmall.copy(fontSize = font, lineHeight = font * 1.28f))
            }
        }
    }
}

/** All measures of a card follow the [scale], which is the width of the picture. */
@Composable
private fun AnnotationCard(annotation: Annotation, scale: Dp, onClick: () -> Unit) = Box(Modifier.fillMaxSize()) {
    val actions = rememberItemActions()
    val openMenu = { actions.openLinkMenu(pageLink(annotation.route, annotation.title, annotation.thumbnail.takeIf { annotation.type == "CHANNEL" })) }
    if (annotation.type == "CHANNEL") {
        var showsCard by remember { mutableStateOf(false) }
        Box(
            Modifier.fillMaxSize().clip(CircleShape).border(lineWidth(1.dp), OnVideo.copy(alpha = 0.65f), CircleShape)
                .clickableLink(onMenu = { showsCard = !showsCard; openMenu() }, onClick = onClick).semantics { contentDescription = annotation.title },
        ) { ItemImage(annotation.thumbnail, Modifier.fillMaxSize(), fallbackIcon = "circle-user") }
        if (showsCard) ChannelCard(annotation, Modifier.align(if (annotation.left < 0.5f) Alignment.TopStart else Alignment.TopEnd))
        return@Box
    }
    val shape = RoundedCornerShape((scale * 0.007f).coerceIn(3.dp, 9.dp) * Otx.shapes.roundness)
    Box(Modifier.fillMaxSize().clip(shape).border(lineWidth(1.dp), OnVideo.copy(alpha = 0.65f), shape).clickableLink(onMenu = openMenu, onClick = onClick)) {
        ItemImage(annotation.thumbnail, Modifier.fillMaxSize())
        val size = (scale * 0.0155f).coerceIn(8.dp, 20.dp).value.sp
        Text(
            annotation.title, Modifier.fillMaxWidth().background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0.88f), Color.Transparent))).padding((scale * 0.0075f).coerceIn(3.dp, 10.dp)),
            OnVideo, style = Otx.type.label.copy(fontSize = size, lineHeight = size * 1.2f, fontWeight = FontWeight.SemiBold).userText(), maxLines = 2, overflow = TextOverflow.Ellipsis,
        )
        val badge = (scale * 0.0125f).coerceIn(8.dp, 15.dp).value.sp
        if (annotation.badge.isNotEmpty()) Text(
            annotation.badge,
            Modifier.align(Alignment.BottomEnd).padding((scale * 0.0055f).coerceIn(3.dp, 8.dp)).clip(RoundedCornerShape(2.dp * Otx.shapes.roundness))
                .background(Color.Black.copy(alpha = 0.78f)).padding(horizontal = 4.dp, vertical = 2.dp),
            OnVideo, style = Otx.type.plainSmall.copy(fontSize = badge, lineHeight = badge * 1.2f),
        )
    }
}

internal const val PAID_PROMOTION_HELP = "https://support.google.com/youtube?p=ppp&nohelpkit=1"

/** Says for the first seconds of playback that the video has a paid promotion, and explains what that is. */
@Composable
internal fun PaidPromotion(model: PlayerModel, isPlaying: Boolean, modifier: Modifier = Modifier) {
    val total = model.page.paidPromotionMs ?: return
    var played by remember(model.page.videoId) { mutableLongStateOf(0L) }
    LaunchedEffect(model.page.videoId, isPlaying) {
        while (isPlaying && played < total) {
            delay(200)
            played += 200
        }
    }
    AnimatedVisibility((played > 0 || isPlaying) && played < total, modifier, enter = fadeIn(), exit = fadeOut()) {
        Row(
            Modifier.padding(start = 8.dp, top = 12.dp).clip(Otx.shapes.extraSmall).background(Color(0xFF202020)).clickable(role = Role.Button) { ShellActions.openLink(PAID_PROMOTION_HELP) }
                .drawBehind { drawRect(Color(0xFF3EA6FF), size = size.copy(width = 4.dp.toPx())) }.heightIn(min = 38.dp).padding(start = 13.dp, end = 7.dp),
            Arrangement.spacedBy(7.dp), Alignment.CenterVertically,
        ) {
            FtIcon("money-check-dollar", null, Modifier.size(20.dp), OnVideo)
            Text(t("Video.Includes paid promotion"), color = OnVideo, style = Otx.type.supporting)
            FtIcon("chevron-right", null, Modifier.size(14.dp), OnVideo)
        }
    }
}

/** What the streams and the decoders do, for those who want to know. */
@OptIn(UnstableApi::class)
@Composable
internal fun StatsOverlay(model: PlayerModel, state: PlayerState, size: IntSize, modifier: Modifier = Modifier) {
    val player = model.controller.player
    var bandwidth by remember { mutableLongStateOf(0L) }
    var ticks by remember { mutableIntStateOf(0) }
    DisposableEffect(player) {
        val listener = object : AnalyticsListener {
            override fun onBandwidthEstimate(eventTime: AnalyticsListener.EventTime, totalLoadTimeMs: Int, totalBytesLoaded: Long, bitrateEstimate: Long) {
                bandwidth = bitrateEstimate
            }
        }
        player.addAnalyticsListener(listener)
        onDispose { player.removeAnalyticsListener(listener) }
    }
    ShownEffect {
        while (true) {
            delay(500)
            ticks++
        }
    }
    fun number(value: Double) = String.format(Locale.ROOT, "%.2f", value)
    val lines = remember(ticks, state, size, bandwidth) {
        val video = player.videoFormat
        val audio = player.audioFormat
        val legacy = state.quality.legacyFormat
        val range = model.seeking.range(state)
        val length = range.endInclusive - range.start
        buildList {
            add(t("Video.Player.Stats.Video ID", "videoId" to model.page.videoId))
            add(t("Video.Player.Stats.Media Formats", "formats" to model.offers.formats.active))
            if (video != null) {
                add(t("Video.Player.Stats.Resolution", "width" to video.width, "height" to video.height, "frameRate" to (video.frameRate.takeIf { it > 0 }?.roundToInt() ?: legacy?.fps ?: "")))
            }
            add(t("Video.Player.Stats.Player Dimensions", "width" to size.width, "height" to size.height))
            val bitrate = legacy?.bitrate ?: ((video?.bitrate?.takeIf { it > 0 } ?: 0) + (audio?.bitrate?.takeIf { it > 0 } ?: 0)).toDouble()
            add(t("Video.Player.Stats.Bitrate", "bitrate" to number(bitrate / 1000)))
            add(t("Video.Player.Stats.Volume", "volumePercentage" to number(player.volume * 100.0)))
            if (bandwidth > 0) add(t("Video.Player.Stats.Bandwidth", "bandwidth" to number(bandwidth / 1000.0)))
            if (length > 0) add(t("Video.Player.Stats.Buffered", "bufferedPercentage" to number(player.totalBufferedDuration / 10.0 / length)))
            player.videoDecoderCounters?.let { counters ->
                counters.ensureUpdated()
                add(t("Video.Player.Stats.Dropped Frames / Total Frames", "droppedFrames" to counters.droppedBufferCount, "totalFrames" to counters.renderedOutputBufferCount + counters.droppedBufferCount))
            }
            fun itag(id: String?) = id?.substringBefore('-')?.takeWhile(Char::isDigit).orEmpty()
            val audioCodec = audio?.codecs ?: audio?.sampleMimeType.orEmpty()
            if (video == null) add(t("Video.Player.Stats.CodecAudio", "audioCodec" to audioCodec, "audioItag" to itag(audio?.id)))
            else add(
                t(
                    if (itag(video.id).isEmpty()) "Video.Player.Stats.CodecsVideoAudioNoItags" else "Video.Player.Stats.CodecsVideoAudio",
                    "videoCodec" to (video.codecs ?: video.sampleMimeType.orEmpty()), "videoItag" to itag(video.id), "audioCodec" to audioCodec, "audioItag" to itag(audio?.id),
                ),
            )
        }
    }
    Column(modifier.padding(5.dp).widthIn(max = 480.dp).clip(RoundedCornerShape(5.dp)).background(Color.Black.copy(alpha = 0.7f)).padding(10.dp)) {
        for (line in lines) Text(line, color = OnVideo, style = Otx.type.caption.copy(fontWeight = FontWeight.Normal, lineHeight = 17.sp).tabular())
    }
}

/** How often the video has repeated, below the player while it does. */
@Composable
internal fun RepeatStats(model: PlayerModel, range: AbRange, modifier: Modifier = Modifier) {
    val corner = 8.dp * Otx.shapes.roundness
    val style = Otx.type.plainSmall.tabular()
    FlowRow(
        modifier.fillMaxWidth().cardBackground(RoundedCornerShape(bottomStart = corner, bottomEnd = corner)).padding(horizontal = 16.dp, vertical = 12.dp),
        Arrangement.spacedBy(24.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            FtIcon("retweet", null, Modifier.size(iconSizeFor(14.sp)), Otx.colors.primary)
            Text(t(if (range.isEnabled) "Video.Player.A-B Repeat.A-B Repeat" else "Video.Player.Repeat Stats.Looping"), color = Otx.colors.text, style = style)
            if (range.isEnabled) Text("${formatExactTime(range.start ?: 0.0)} – ${formatExactTime(range.end ?: 0.0)}", color = Otx.colors.text, style = style)
        }
        RepeatStat("${model.repeats}", tCount("Video.Player.Repeat Stats.Repeats", model.repeats.toLong()), style)
        RepeatStat(formatTime(model.secondsRepeated), t("Video.Player.Repeat Stats.Time Spent"), style)
    }
}

@Composable
private fun RepeatStat(value: String, label: String, style: TextStyle) = Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
    Text(value, color = Otx.colors.text, style = style)
    Text(label, color = Otx.colors.textSecondary, style = style)
}

/** Holding a channel offers to subscribe to it without leaving the video. */
@Composable
private fun ChannelCard(annotation: Annotation, modifier: Modifier) = Column(
    modifier.wrapContentSize(Alignment.TopStart, unbounded = true).offset(y = 24.dp).widthIn(max = 260.dp).clip(Otx.shapes.medium).background(Color(0xF0212529)).padding(12.dp), Arrangement.spacedBy(8.dp),
) {
    Text(annotation.title, color = OnVideo, style = Otx.type.label.userText(), maxLines = 1, overflow = TextOverflow.Ellipsis)
    annotation.channelId?.let { SubscribeButton(it, annotation.title, thumbnail = annotation.thumbnail, isAlone = true) }
    if (annotation.description.isNotEmpty()) Text(annotation.description, color = OnVideo.copy(alpha = 0.76f), style = Otx.type.caption.userText(), maxLines = 3, overflow = TextOverflow.Ellipsis)
}
