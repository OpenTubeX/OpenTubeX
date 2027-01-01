package org.opentubex.app.player.engine.session

import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.ForwardingSimpleBasePlayer
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import org.opentubex.app.player.engine.MediaInfo
import org.opentubex.app.player.engine.PlayerController

/**
 * The player as the system's media controls see it. They get the title and the
 * buttons that the page offers, and what they do goes through the controller,
 * like the buttons of the interface.
 */
@OptIn(UnstableApi::class)
internal class SessionPlayer(private val controller: PlayerController) : ForwardingSimpleBasePlayer(controller.player) {
    /** The title, the artwork or the offered buttons changed. */
    fun refresh() = invalidateState()

    override fun getState(): State {
        controller.shownExpected?.let { return loading(it.info) }
        val state = controller.state.value
        val actions = controller.mediaActions.value
        val commands = Player.Commands.Builder().addAll(
            Player.COMMAND_PLAY_PAUSE, Player.COMMAND_PREPARE, Player.COMMAND_STOP, Player.COMMAND_SET_SPEED_AND_PITCH, Player.COMMAND_RELEASE,
            Player.COMMAND_GET_CURRENT_MEDIA_ITEM, Player.COMMAND_GET_TIMELINE, Player.COMMAND_GET_METADATA, Player.COMMAND_GET_AUDIO_ATTRIBUTES,
            Player.COMMAND_GET_VOLUME, Player.COMMAND_GET_DEVICE_VOLUME, Player.COMMAND_SET_DEVICE_VOLUME_WITH_FLAGS,
            Player.COMMAND_ADJUST_DEVICE_VOLUME_WITH_FLAGS, Player.COMMAND_GET_TEXT, Player.COMMAND_GET_TRACKS,
        )
        if (state.isSeekable) {
            commands.addAll(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM, Player.COMMAND_SEEK_BACK, Player.COMMAND_SEEK_FORWARD, Player.COMMAND_SEEK_TO_DEFAULT_POSITION)
        }
        commands.addSkips(actions)

        val metadata = metadata(state.info)
            .setDurationMs(state.durationSeconds?.takeIf { !state.isLive }?.let { (it * 1000).toLong() })
            .build()
        return super.getState().buildUpon()
            .setAvailableCommands(commands.build())
            .setPlaylist(player.currentTimeline, player.currentTracks, metadata)
            .build()
    }

    /** Android shows its own previous and next buttons for these commands, so they follow the user's buttons. */
    private fun Player.Commands.Builder.addSkips(available: Set<MediaAction>) {
        val skips = MediaButtons.skips(controller.settingsChanges.value.mediaButtons, available)
        if (MediaAction.PREVIOUS in skips) addAll(Player.COMMAND_SEEK_TO_PREVIOUS, Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
        if (MediaAction.NEXT in skips) addAll(Player.COMMAND_SEEK_TO_NEXT, Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
    }

    private fun metadata(info: MediaInfo) = MediaMetadata.Builder()
        .setTitle(info.title)
        .setArtist(info.artist)
        .setArtworkUri(info.artworkUrl?.let(Uri::parse))

    /** A video that buffers, for which Media3 keeps the service in the foreground, although the player has none yet. */
    private fun loading(info: MediaInfo): State {
        val commands = Player.Commands.Builder().addAll(
            Player.COMMAND_PLAY_PAUSE, Player.COMMAND_STOP, Player.COMMAND_RELEASE,
            Player.COMMAND_GET_CURRENT_MEDIA_ITEM, Player.COMMAND_GET_TIMELINE, Player.COMMAND_GET_METADATA, Player.COMMAND_GET_AUDIO_ATTRIBUTES,
            Player.COMMAND_GET_VOLUME, Player.COMMAND_GET_DEVICE_VOLUME, Player.COMMAND_SET_DEVICE_VOLUME_WITH_FLAGS, Player.COMMAND_ADJUST_DEVICE_VOLUME_WITH_FLAGS,
        )
        commands.addSkips(buildSet {
            if (info.hasPrevious) add(MediaAction.PREVIOUS)
            if (info.hasNext) add(MediaAction.NEXT)
        })
        return super.getState().buildUpon()
            .setAvailableCommands(commands.build())
            .setPlaylist(listOf(MediaItemData.Builder("loading").setMediaMetadata(metadata(if (info.title.isEmpty()) info.copy(title = APP_NAME) else info).build()).setIsPlaceholder(true).build()))
            .setCurrentMediaItemIndex(0)
            .setContentPositionMs(0)
            .setContentBufferedPositionMs(PositionSupplier.ZERO)
            .setTotalBufferedDurationMs(PositionSupplier.ZERO)
            .setPlayerError(null)
            .setPlayWhenReady(true, Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST)
            .setPlaybackState(Player.STATE_BUFFERING)
            .build()
    }

    override fun handleSetPlayWhenReady(playWhenReady: Boolean): ListenableFuture<*> = done {
        if (!playWhenReady) controller.pauseByControls()
        // One that still loads plays by itself.
        else if (controller.shownExpected == null) controller.play()
    }

    override fun handleStop(): ListenableFuture<*> = done(controller::stopByControls)

    override fun handleSeek(mediaItemIndex: Int, positionMs: Long, seekCommand: Int): ListenableFuture<*> = done {
        when (seekCommand) {
            Player.COMMAND_SEEK_TO_NEXT, Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM -> controller.perform(MediaAction.NEXT)
            Player.COMMAND_SEEK_TO_PREVIOUS, Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM -> controller.perform(MediaAction.PREVIOUS)
            Player.COMMAND_SEEK_BACK -> controller.perform(MediaAction.REWIND)
            Player.COMMAND_SEEK_FORWARD -> controller.perform(MediaAction.FAST_FORWARD)
            Player.COMMAND_SEEK_TO_DEFAULT_POSITION -> controller.goToLive()
            else -> controller.seekTo(positionMs / 1000.0)
        }
    }

    /** The player outlives its session. */
    override fun handleRelease(): ListenableFuture<*> = done {}

    private companion object {
        const val APP_NAME = "OpenTubeX"
    }

    private inline fun done(action: () -> Unit): ListenableFuture<*> {
        action()
        return Futures.immediateVoidFuture()
    }
}
