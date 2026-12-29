package org.opentubex.app.player.stage

import android.graphics.Bitmap
import androidx.annotation.OptIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.graphics.asImageBitmap
import androidx.core.graphics.createBitmap
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.video.VideoFrameMetadataListener
import kotlin.math.roundToInt
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.withTimeoutOrNull
import org.opentubex.app.design.BehindWindow

/** Keeps [BehindWindow] supplied with the video while surfaces lie above it that blur it. */
@Composable
internal fun CopiesPicture(player: ExoPlayer) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(player, lifecycle) {
        // The last copy stays while the app is hidden, and shows until the next one when it comes back.
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            snapshotFlow { BehindWindow.isCovered }.collectLatest { if (it) PictureCopies.follow(player) else BehindWindow.show(null) }
        }
    }
}

/**
 * Whether glass above the video can show at once with the video in it. Asking for that starts the copies.
 *
 * @param isWanted while there is such glass or about to be
 */
@Composable
internal fun rememberHasCopies(isWanted: Boolean): Boolean {
    if (!isWanted) return true
    DisposableEffect(Unit) {
        BehindWindow.count(1)
        onDispose { BehindWindow.count(-1) }
    }
    return BehindWindow.isReady
}

/** [isWanted], but only from the moment that something [isReady]. After that it stays when that is no longer the case. */
@Composable
internal fun startsWith(isReady: Boolean, isWanted: Boolean): Boolean {
    val started = remember { booleanArrayOf(false) }
    val isOn = isWanted && (isReady || started[0])
    SideEffect { started[0] = isOn }
    return isOn
}

/** The longer side of a copy, in pixels. Nothing smaller than the weakest blur is left to see in it. */
private const val COPY_SIZE = 256
/** Between two copies. A blur hides that some frames of the video are missing. */
private const val INTERVAL_MS = 40L
/** The surface has a frame once it shows it, which can be a moment after the time that the player asked for. */
private const val SETTLE_MS = 8L
/** What waits for the first copy shows without one after this. */
private const val LIMIT_MS = 400L
/** An older copy no longer has the colors of a video that plays. */
private const val MAX_AGE_MS = 100L

internal object PictureCopies {
    /** The interface can still draw the last copy while the next one comes. */
    private var spare: Bitmap? = null
    private var shown: Bitmap? = null
    private var copiedAt = 0L
    /** When the last frame of the video gets on the display. */
    @Volatile private var releasedAt = 0L

    /** On the clock of the frames, which is the one of System.nanoTime(). */
    private fun now() = System.nanoTime() / 1_000_000

    /** The last copy, null when there is none or when the video has gone on since. */
    fun latest(): Bitmap? = shown?.takeIf { BehindWindow.frame != null && (releasedAt + SETTLE_MS <= copiedAt || now() - copiedAt < MAX_AGE_MS) }

    /** Copies the frame that shows, and then later ones, but not too soon after the last and only once that was seen. A paused video has none. */
    @OptIn(UnstableApi::class)
    suspend fun follow(player: ExoPlayer) {
        val releases = Channel<Long>(Channel.CONFLATED)
        val listener = VideoFrameMetadataListener { _, releaseTimeNs, _, _ ->
            releasedAt = releaseTimeNs / 1_000_000
            releases.trySend(releasedAt)
        }
        player.setVideoFrameMetadataListener(listener)
        try {
            // The surface can still be on its way.
            withTimeoutOrNull(LIMIT_MS) { while (!copy()) delay(SETTLE_MS) }
            if (BehindWindow.frame == null) BehindWindow.showWithoutCopies()
            for (release in releases) {
                BehindWindow.awaitDrawn()
                delay(maxOf(release + SETTLE_MS, copiedAt + INTERVAL_MS) - now())
                copy()
            }
        } finally {
            player.clearVideoFrameMetadataListener(listener)
        }
    }

    private suspend fun copy(): Boolean {
        val place = BehindWindow.place
        if (place.isEmpty) return false
        val scale = COPY_SIZE / maxOf(place.width, place.height)
        val width = (place.width * scale).roundToInt().coerceAtLeast(1)
        val height = (place.height * scale).roundToInt().coerceAtLeast(1)
        val target = spare?.takeIf { it.width == width && it.height == height } ?: createBitmap(width, height).apply { setHasAlpha(false) }
        spare = target
        val time = now()
        if (!VideoSurface.copyInto(target)) return false
        copiedAt = time
        spare = shown
        shown = target
        BehindWindow.show(BehindWindow.Frame(target.asImageBitmap()))
        return true
    }
}
