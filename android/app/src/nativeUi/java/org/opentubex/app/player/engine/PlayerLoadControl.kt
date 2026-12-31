package org.opentubex.app.player.engine

import android.app.ActivityManager
import android.content.Context
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.LoadControl
import androidx.media3.exoplayer.analytics.PlayerId
import androidx.media3.exoplayer.source.TrackGroupArray
import androidx.media3.exoplayer.trackselection.ExoTrackSelection
import androidx.media3.exoplayer.upstream.Allocator
import androidx.media3.exoplayer.upstream.DefaultAllocator
import kotlin.math.max
import kotlin.math.min

/**
 * How much of a video stays loaded, by the buffer settings and within the
 * memory of the app. Media is kept in memory, so high bitrates can hold less
 * than the settings ask for. What plays next then goes before what played.
 */
@OptIn(UnstableApi::class)
internal class PlayerLoadControl(private val memoryBudgetBytes: Int) : LoadControl {
    data class Settings(val aheadSeconds: Int = 180, val behindSeconds: Int = 300, val beforePlayingSeconds: Int = 0)

    @Volatile var settings = Settings()
    /** A paused video that nobody sees only loads enough to start. */
    @Volatile var isIdle = false

    private val allocator = DefaultAllocator(/* trimOnReset = */ true, C.DEFAULT_BUFFER_SEGMENT_SIZE).apply { setTargetBufferSize(memoryBudgetBytes) }
    private var backBufferUs = Long.MAX_VALUE

    override fun onPrepared(playerId: PlayerId) {}
    override fun onTracksSelected(parameters: LoadControl.Parameters, trackGroups: TrackGroupArray, trackSelections: Array<ExoTrackSelection?>) {}
    override fun onStopped(playerId: PlayerId) {}
    override fun onReleased(playerId: PlayerId) = allocator.reset()
    override fun getAllocator(playerId: PlayerId): Allocator = allocator

    /** The most there can be. [BackBufferSource] discards more of it when the memory runs low. */
    override fun getBackBufferDurationUs(playerId: PlayerId): Long = MAX_BACK_BUFFER_US
    override fun retainBackBufferFromKeyframe(playerId: PlayerId): Boolean = true

    /** How much of what has played may stay, checked again and again while a video plays. */
    fun currentBackBufferUs(): Long {
        val wanted = settings.behindSeconds.coerceIn(BUFFER_SECONDS) * 1_000_000L
        val used = allocator.totalBytesAllocated.toDouble() / memoryBudgetBytes
        backBufferUs = when {
            used > BACK_BUFFER_SHARE -> max(MIN_BACK_BUFFER_US, (min(backBufferUs, wanted) * 0.9).toLong())
            else -> min(wanted, if (backBufferUs > wanted) wanted else backBufferUs + 1_000_000)
        }
        return backBufferUs
    }

    /** Frees the memory that the allocator keeps for later. Returns how many bytes the media takes. */
    fun trim(): Int {
        allocator.setTargetBufferSize(0)
        allocator.setTargetBufferSize(memoryBudgetBytes)
        return allocator.totalBytesAllocated
    }

    override fun shouldContinueLoading(parameters: LoadControl.Parameters): Boolean {
        val buffered = parameters.bufferedDurationUs
        val goalSeconds = settings.aheadSeconds.coerceIn(BUFFER_SECONDS).let { if (isIdle) min(it, BUFFER_SECONDS.first) else it }
        if (buffered >= goalSeconds * 1_000_000L) return false
        // Some seconds always load, as playback would stand still otherwise.
        return allocator.totalBytesAllocated < memoryBudgetBytes || buffered < MIN_BUFFER_US
    }

    override fun shouldStartPlayback(parameters: LoadControl.Parameters): Boolean {
        val needed = max(settings.beforePlayingSeconds.coerceIn(0, 10) * 1_000_000L, if (parameters.rebuffering) REBUFFER_US else START_BUFFER_US)
        if (parameters.bufferedDurationUs / parameters.playbackSpeed >= needed) return true
        return allocator.totalBytesAllocated >= memoryBudgetBytes
    }

    companion object {
        private val BUFFER_SECONDS = 10..600
        private const val MAX_BACK_BUFFER_US = 600_000_000L
        private const val MIN_BACK_BUFFER_US = 10_000_000L
        private const val MIN_BUFFER_US = 10_000_000L
        private const val START_BUFFER_US = 500_000L
        /** After playback ran out of data once, it waits a little longer, so that it does not do so again right away. */
        private const val REBUFFER_US = 1_500_000L
        /** From this share of the memory on, what has played makes room for what comes next. */
        private const val BACK_BUFFER_SHARE = 0.7

        /** Less than half of the memory that Android gives the app. */
        fun memoryBudget(context: Context): Int {
            val manager = context.getSystemService(ActivityManager::class.java)
            val megabytes = (Runtime.getRuntime().maxMemory() / (1024 * 1024)).coerceAtMost(manager.memoryClass.toLong().coerceAtLeast(64) * 2)
            return (megabytes * 2 / 5).coerceIn(32, 400).toInt() * 1024 * 1024
        }
    }
}
