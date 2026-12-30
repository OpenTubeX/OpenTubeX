package org.opentubex.app.player.overlays

import androidx.compose.foundation.Image
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.ceil
import kotlinx.coroutines.delay
import org.opentubex.app.core.t
import org.opentubex.app.design.DurationText
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.ShownEffect
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.scrollsOverflow
import org.opentubex.app.design.TooltipArea
import org.opentubex.app.design.tabular
import org.opentubex.app.design.userText
import org.opentubex.app.items.cards.ItemImage
import org.opentubex.app.items.cards.clickableLink
import org.opentubex.app.items.pageLink
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.player.controls.OnVideo
import org.opentubex.app.player.controls.PlayerSurface
import org.opentubex.app.player.model.ListVideo
import org.opentubex.app.player.model.PlayerModel
import org.opentubex.app.player.model.PlayerPage
import org.opentubex.app.player.stage.ShortsFeed

/** The thumbnail of the video, for as long as there is no picture. */
@Composable
internal fun Poster(model: PlayerModel, modifier: Modifier = Modifier, contentScale: ContentScale = ContentScale.Fit) =
    Box(modifier.background(Color.Black)) {
        val thumbnail = model.page.thumbnail
        val frame = if (model.isShorts) ShortsFeed.Frames[model.page.videoId] else null
        if (frame != null) Image(frame, null, Modifier.fillMaxSize(), contentScale = contentScale)
        else if (!thumbnail.isNullOrEmpty()) ItemImage(thumbnail, Modifier.fillMaxSize(), contentScale, isDownloaded = model.page.downloaded)
    }

/** Centers something in the player, unless that puts it under the title or the controls. */
private fun Modifier.between(top: Dp, bottom: Dp) = layout { measurable, constraints ->
    val height = constraints.maxHeight
    val start = top.roundToPx()
    val end = height - bottom.roundToPx()
    val placeable = measurable.measure(constraints.copy(minWidth = 0, minHeight = 0, maxHeight = (end - start).coerceAtLeast(0)))
    layout(constraints.maxWidth, height) { placeable.place((constraints.maxWidth - placeable.width) / 2, ((height - placeable.height) / 2).coerceAtMost(end - placeable.height).coerceAtLeast(start)) }
}

/** What the controls cover at the bottom of the end screen. */
internal val END_SCREEN_BOTTOM = 76.dp

/**
 * What to watch next, once the video is over, see EndedScreen.css. Small players show one video, larger ones a row of them.
 *
 * @param top what the title covers, and [bottom] what the controls do
 * @param row the height of the row at the bottom of a television, which already lists the videos
 */
@Composable
internal fun EndScreen(model: PlayerModel, top: Dp, bottom: Dp, onOpen: (ListVideo) -> Unit, onReplay: () -> Unit, modifier: Modifier = Modifier, row: Dp = 0.dp) = BoxWithConstraints(modifier.fillMaxSize()) {
    val videos = if (row == 0.dp) model.page.endScreen else emptyList()
    Poster(model, Modifier.fillMaxSize())
    Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.65f)))
    val margin = if (maxHeight < 152.dp && maxWidth < 560.dp) 4.dp else 10.dp
    val band = Modifier.fillMaxSize().between(top + margin, bottom + margin)
    val space = (maxHeight - top - bottom - margin * 2).coerceAtLeast(0.dp)
    when {
        videos.isEmpty() -> Box(band, Alignment.Center) { ReplayButton(onReplay) }
        maxWidth < 560.dp || maxHeight < 380.dp -> NextVideo(videos.first(), maxWidth, maxHeight, space, { onOpen(videos.first()) }, onReplay, band)
        else -> {
            // The cards with their texts and the heading have to fit into the space.
            val columns = if (maxWidth >= 760.dp) 4 else 3
            val card = minOf((maxWidth - 40.dp - NEXT_GAP * (columns - 1)) / columns, (space - REPLAY - NEXT_GAP - 64.dp) * (16f / 9)).coerceAtLeast(96.dp)
            Column(band.width(card * columns + NEXT_GAP * (columns - 1)), Arrangement.spacedBy(NEXT_GAP)) {
                Row(Modifier.fillMaxWidth().height(REPLAY), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                    NextHeading()
                    ReplayButton(onReplay)
                }
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(NEXT_GAP)) {
                    for (video in videos.take(columns)) {
                        val interactions = remember { MutableInteractionSource() }
                        TooltipArea(video.title, Modifier.width(card), opensAbove = true) {
                            Column(Modifier.opens(video, interactions) { onOpen(video) }) {
                                Thumbnail(video, Modifier.fillMaxWidth(), 6, interactions)
                                NextTitle(video.title, 2, Modifier.padding(top = 10.dp))
                                NextAuthor(video.author, Modifier.padding(top = 4.dp))
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Modifier.opens(video: ListVideo, interactions: MutableInteractionSource?, onOpen: () -> Unit): Modifier {
    val actions = rememberItemActions()
    return clickableLink(interactions, { actions.openLinkMenu(pageLink(video.route, video.title)) }, LocalIndication.current, onOpen)
}

private val NEXT_GAP = 12.dp
private val REPLAY = 32.dp

/** One video beside its title, with less about it the lower the player is. */
@Composable
private fun NextVideo(video: ListVideo, width: Dp, height: Dp, space: Dp, onOpen: () -> Unit, onReplay: () -> Unit, modifier: Modifier) {
    val thumbnail = minOf(width * 0.45f, space * (16f / 9))
    Row(modifier.padding(horizontal = 14.dp).fillMaxWidth().height(minOf(space, maxOf(thumbnail * (9f / 16), 114.dp))), Arrangement.spacedBy(NEXT_GAP), Alignment.CenterVertically) {
        val interactions = remember { MutableInteractionSource() }
        TooltipArea(video.title, Modifier.width(thumbnail), opensAbove = true) {
            Thumbnail(video, Modifier.opens(video, interactions, onOpen).semantics { contentDescription = video.title }, 6, interactions)
        }
        Column(Modifier.weight(1f).fillMaxHeight(), if (height < 152.dp) Arrangement.Center else Arrangement.SpaceBetween) {
            if (height >= 152.dp) Column(Modifier.weight(1f, fill = false).opens(video, null, onOpen)) {
                if (height >= 190.dp) NextHeading()
                TooltipArea(video.title, opensAbove = true) { NextTitle(video.title, if (height >= 170.dp) 2 else 1) }
                if (height >= 200.dp) NextAuthor(video.author)
            }
            ReplayButton(onReplay)
        }
    }
}

@Composable
private fun NextHeading() = Text(t("Up Next"), color = OnVideo.copy(alpha = 0.75f), style = Otx.type.caption.copy(fontSize = 12.sp, lineHeight = 18.sp), maxLines = 1)

@Composable
private fun NextTitle(title: String, lines: Int, modifier: Modifier = Modifier) =
    Text(title, modifier, OnVideo, style = Otx.type.label.copy(fontSize = 13.sp, lineHeight = 16.25.sp, fontWeight = FontWeight.SemiBold).userText(), maxLines = lines, overflow = TextOverflow.Ellipsis)

@Composable
private fun NextAuthor(author: String, modifier: Modifier = Modifier) =
    Text(author, modifier, OnVideo.copy(alpha = 0.7f), style = Otx.type.caption.copy(fontSize = 12.sp, lineHeight = 15.6.sp).userText(), maxLines = 1, overflow = TextOverflow.Ellipsis)

@Composable
private fun ReplayButton(onClick: () -> Unit) {
    val label = t("Video.Player.Controls.Replay")
    PlayerSurface(label, onClick, corner = REPLAY / 2, fill = Color.White.copy(alpha = 0.18f)) {
        Row(Modifier.height(REPLAY).padding(start = 10.dp, end = 14.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
            FtIcon("replay", null, Modifier.size(16.dp), OnVideo)
            Text(label, color = OnVideo, style = Otx.type.label.copy(fontSize = 13.sp, fontWeight = FontWeight.SemiBold), maxLines = 1)
        }
    }
}

/** @param interactions of the control that it belongs to, which can turn the length into the regular one */
@Composable
internal fun Thumbnail(video: ListVideo, modifier: Modifier, radius: Int, interactions: InteractionSource) = Box(modifier.aspectRatio(16f / 9).clip(Otx.shapes.corner(radius.dp))) {
    ItemImage(video.thumbnail, Modifier.fillMaxSize())
    val badge = if (video.isLive) t("Video.Live") else video.durationText
    if (badge != null) DurationText(
        badge, video.regularDurationText.takeUnless { video.isLive }, interactions, Modifier.align(Alignment.BottomEnd).padding(4.dp).clip(RoundedCornerShape(4.dp)).background(Color.Black.copy(alpha = 0.8f)).padding(horizontal = 4.dp, vertical = 1.dp),
        OnVideo, style = Otx.type.captionStrong.copy(fontSize = 11.sp).tabular(),
    )
}

/**
 * Counts down to the next video, which can also start at once or not at all. See AutoplayCountdownOverlay.css.
 *
 * @param content for all but the background, which always covers the controls
 */
@Composable
internal fun AutoplayCountdown(countdown: PlayerPage.Countdown, onCancel: () -> Unit, onPlay: () -> Unit, content: Modifier = Modifier) = BoxWithConstraints(Modifier.fillMaxSize().background(Color.Black).clickable(enabled = false) {}) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    ShownEffect(countdown.endsAt) {
        while (true) {
            now = System.currentTimeMillis()
            delay(200)
        }
    }
    val seconds = ceil((countdown.endsAt - now) / 1000.0).toInt().coerceAtLeast(0)
    val video = countdown.video
    val isLow = maxHeight <= 440.dp
    val isTiny = isLow && maxWidth <= 360.dp
    val isNarrow = maxWidth <= 600.dp
    val margin = if (isNarrow) 16.dp else 20.dp
    val width = (maxWidth - margin * 2).let { room ->
        when {
            isTiny -> room
            isLow -> minOf(680.dp, room * 0.92f)
            isNarrow -> minOf(360.dp, room)
            else -> minOf(440.dp, room * 0.65f)
        }
    }
    val heading = @Composable {
        Text(
            t("Video.Player.Up next in {seconds}", "seconds" to seconds), Modifier.padding(bottom = if (isTiny) 6.dp else 12.dp).semantics { liveRegion = LiveRegionMode.Polite }, OnVideo.copy(alpha = 0.7f),
            style = Otx.type.supporting.copy(fontSize = if (isTiny) 12.sp else 15.sp, lineHeight = if (isTiny) 15.6.sp else 19.5.sp).tabular(), maxLines = 1,
        )
    }
    val texts = @Composable { modifier: Modifier ->
        Text(
            video.title, modifier, OnVideo, style = Otx.type.rowTitle.copy(fontSize = if (isTiny) 13.sp else 18.sp, lineHeight = if (isTiny) 17.5.sp else 24.3.sp, fontWeight = FontWeight.Normal).userText(), maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        if (!isTiny && video.author.isNotEmpty()) Text(video.author, Modifier.padding(top = 4.dp), OnVideo.copy(alpha = 0.62f), style = Otx.type.supporting.copy(fontSize = 14.sp, lineHeight = 18.2.sp).userText(), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
    val thumbnail = @Composable { size: Modifier ->
        val interactions = remember { MutableInteractionSource() }
        Thumbnail(video, size.hoverable(interactions), 8, interactions)
    }
    val height = if (isTiny) 26.dp else if (isLow) 32.dp else 36.dp
    val buttons = @Composable { modifier: Modifier ->
        Row(modifier.fillMaxWidth(), Arrangement.spacedBy(if (isTiny) 4.dp else 8.dp)) {
            CountdownButton("xmark", t("Cancel"), Color(0xFF252525), height, Modifier.weight(1f), onCancel)
            CountdownButton("play", t("Video.Player.Play now"), Color(0xFF5A5A5A), height, Modifier.weight(1f), onPlay)
        }
    }
    Column(content.align(Alignment.Center).padding(margin).width(width).scrollsOverflow()) {
        heading()
        if (isLow) Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), Arrangement.spacedBy(if (isTiny) 8.dp else 14.dp)) {
            // The narrower column still has room for both buttons.
            thumbnail(if (isTiny) Modifier.weight(1f) else Modifier.width(minOf((width - 14.dp) * (1.4f / 2.4f), width - 14.dp - 160.dp)))
            Column(Modifier.weight(1f).fillMaxHeight(), Arrangement.SpaceBetween) {
                Column { texts(Modifier) }
                buttons(Modifier.padding(top = if (isTiny) 6.dp else 10.dp))
            }
        } else {
            thumbnail(Modifier.fillMaxWidth())
            texts(Modifier.padding(top = 12.dp))
            buttons(Modifier.padding(top = 14.dp))
        }
    }
}

@Composable
private fun CountdownButton(icon: String, label: String, color: Color, height: Dp, modifier: Modifier, onClick: () -> Unit) {
    val size = if (height < 30.dp) 9.sp else if (height < 36.dp) 12.sp else 14.sp
    PlayerSurface(label, onClick, modifier, corner = height / 2, fill = color) {
        Row(Modifier.heightIn(min = height).padding(horizontal = if (height < 30.dp) 3.dp else 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            FtIcon(icon, null, Modifier.size(iconSizeFor(size)), OnVideo)
            Text(label.uppercase(), color = OnVideo, style = Otx.type.label.copy(fontSize = size, fontWeight = FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}
