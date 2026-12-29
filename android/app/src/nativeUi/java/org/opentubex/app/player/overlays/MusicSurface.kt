package org.opentubex.app.player.overlays

import android.os.Build
import androidx.compose.animation.core.withInfiniteAnimationFrameNanos
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.scale
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleStartEffect
import kotlinx.coroutines.delay
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.Otx
import org.opentubex.app.design.userText
import org.opentubex.app.items.cards.ItemImage
import org.opentubex.app.player.controls.OnVideo
import org.opentubex.app.player.engine.audio.AudioSpectrum
import org.opentubex.app.player.model.PlayerModel

/** The artwork, title and artist in place of a picture, for music and for sound only. */
@Composable
internal fun MusicSurface(model: PlayerModel, isPlaying: Boolean, modifier: Modifier = Modifier) = BoxWithConstraints(modifier.fillMaxSize().background(Color(0xFF080808)).clipToBounds()) {
    val page = model.page
    val visualizes by rememberSetting("musicVisualizer", true)
    ItemImage(page.thumbnail, Modifier.fillMaxSize().scale(1.14f).graphicsLayer { alpha = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) 0.42f else 0.22f }.blur(30.dp), isDownloaded = page.downloaded)
    Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0.16f), Color.Black.copy(alpha = 0.62f)))))
    if (visualizes && !Otx.reducedMotion) Visualizer(
        model.controller.spectrum, isPlaying,
        Modifier.align(Alignment.BottomCenter).padding(bottom = maxHeight * 0.11f).fillMaxWidth().height(maxHeight * 0.42f).padding(horizontal = 12.dp).graphicsLayer { alpha = 0.48f },
    )
    val artist = page.artist ?: page.channelName
    val width = maxWidth.value
    val height = maxHeight
    if (maxWidth <= 560.dp) {
        val artwork = minOf(maxWidth * 0.42f, maxHeight * 0.34f)
        // Above the seek bar and the buttons
        Column(Modifier.align(Alignment.Center).padding(bottom = 48.dp).fillMaxWidth(0.82f), Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally) {
            Artwork(model, Modifier.size(artwork), ContentScale.Fit)
            Text(
                page.title, color = OnVideo, style = Otx.type.rowTitle.copy(fontSize = (width * 0.05f).coerceIn(16f, 24f).sp, lineHeight = (width * 0.057f).coerceIn(18f, 28f).sp, fontWeight = FontWeight(650)).userText(),
                textAlign = TextAlign.Center, maxLines = if (height < 200.dp) 1 else 2, overflow = TextOverflow.Ellipsis,
            )
            Artist(model, artist, avatar = 24.dp, text = (width * 0.038f).coerceIn(13f, 18f).sp)
        }
    } else {
        val artwork = (maxWidth * 0.28f).coerceIn(120.dp, 340.dp).coerceAtMost(maxHeight * 0.48f)
        val space = (maxWidth * 0.013f).coerceIn(8.dp, 16.dp)
        val avatar = (maxWidth * 0.028f).coerceIn(24.dp, 40.dp)
        Row(
            Modifier.align(Alignment.Center).padding(bottom = (maxHeight * 0.08f).coerceIn(42.dp, 88.dp)).widthIn(max = 980.dp).fillMaxWidth(0.82f),
            Arrangement.spacedBy((maxWidth * 0.04f).coerceIn(20.dp, 56.dp)), Alignment.CenterVertically,
        ) {
            Artwork(model, Modifier.size(artwork), ContentScale.Fit)
            Column(verticalArrangement = Arrangement.spacedBy(space)) {
                Text(
                    page.title, color = OnVideo, style = Otx.type.rowTitle.copy(fontSize = (width * 0.031f).coerceIn(20f, 42f).sp, lineHeight = (width * 0.0353f).coerceIn(23f, 48f).sp, fontWeight = FontWeight(650)).userText(),
                    maxLines = 3, overflow = TextOverflow.Ellipsis,
                )
                Artist(model, artist, avatar, text = (width * 0.018f).coerceIn(14f, 23f).sp)
            }
        }
    }
}

/** The cover, square, which is all that the mini player shows. */
@Composable
internal fun Artwork(model: PlayerModel, modifier: Modifier = Modifier, contentScale: ContentScale = ContentScale.Crop) {
    val shape = Otx.shapes.medium
    Box(modifier.shadow(16.dp, shape).clip(shape).background(Color(0xFF202020))) { ItemImage(model.page.thumbnail, Modifier.fillMaxSize(), contentScale, fallbackIcon = "music", isDownloaded = model.page.downloaded) }
}

@Composable
private fun Artist(model: PlayerModel, name: String, avatar: Dp, text: TextUnit) {
    if (name.isEmpty()) return
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        FtAvatar(model.page.channelThumbnail, avatar)
        Text(name, color = OnVideo.copy(alpha = 0.78f), style = Otx.type.label.copy(fontSize = text).userText(), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

private const val BARS = 48
private const val FRAME_MS = 25L

/** Bars that follow the frequencies of the sound. */
@Composable
private fun Visualizer(spectrum: AudioSpectrum, isPlaying: Boolean, modifier: Modifier) {
    val levels = remember { FloatArray(BARS) }
    var frame by remember { mutableIntStateOf(0) }
    LifecycleStartEffect(isPlaying) {
        spectrum.isActive = isPlaying
        onStopOrDispose { spectrum.isActive = false }
    }
    LaunchedEffect(isPlaying) {
        if (!isPlaying) return@LaunchedEffect
        while (true) {
            withInfiniteAnimationFrameNanos {
                spectrum.read(levels)
                frame++
            }
            // Waits less than two frames of a 60 Hz display, which makes it 30 a second there.
            delay(FRAME_MS)
        }
    }
    Canvas(modifier) {
        frame
        val slot = size.width / BARS
        val width = slot * 0.62f
        val radius = CornerRadius(minOf(6.dp.toPx(), width / 2))
        for (bar in 0 until BARS) {
            val height = size.height * (0.018f + 0.82f * levels[bar])
            val top = Offset(bar * slot + (slot - width) / 2, size.height - height)
            drawRoundRect(Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.95f), Color.White.copy(alpha = 0.18f)), top.y, size.height), top, Size(width, height), radius)
        }
    }
}
