package org.opentubex.app.player.engine.session

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.util.Log
import android.view.KeyEvent
import androidx.annotation.DrawableRes
import androidx.annotation.OptIn
import androidx.annotation.StringRes
import androidx.compose.runtime.snapshotFlow
import androidx.core.content.IntentCompat
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.CacheBitmapLoader
import androidx.media3.session.CommandButton
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSession.ConnectionResult
import androidx.media3.session.MediaSession.ControllerInfo
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionResult
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import org.opentubex.app.MainActivity
import org.opentubex.app.PlayerPlatform
import org.opentubex.app.R
import org.opentubex.app.core.Translations
import org.opentubex.app.player.engine.PlayerController

/**
 * Keeps [PlayerController] playing while the app is in the background, and
 * offers it to the notification, the lock screen and headsets. Media3 makes it
 * a foreground service while something plays, and for ten minutes after that.
 */
@OptIn(UnstableApi::class)
class PlaybackService : MediaSessionService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private lateinit var controller: PlayerController
    private var session: MediaSession? = null
    private val headset = HeadsetKeys(scope, { controller.perform(it) }) { if (!controller.settingsChanges.value.ignoresHeadphoneButtons) controller.togglePlay() }

    override fun onCreate() {
        super.onCreate()
        PlayerPlatform.createNotificationChannels(this)
        controller = PlayerController.get(this)
        val sessionPlayer = controller.sessionPlayer
        setMediaNotificationProvider(
            DefaultMediaNotificationProvider.Builder(this)
                .setChannelId(PlayerPlatform.PLAYBACK_CHANNEL)
                .setChannelName(R.string.notification_channel_media_playback_name)
                .build()
                .apply { setSmallIcon(R.drawable.ic_stat_opentubex) }
        )
        val session = MediaSession.Builder(this, sessionPlayer)
            .setCallback(Callback())
            .setBitmapLoader(CacheBitmapLoader(ArtworkLoader()))
            .setSessionActivity(showPlayer())
            .build()
        this.session = session
        setListener(object : Listener {
            override fun onForegroundServiceStartNotAllowedException() = controller.onServiceRefused()
        })
        addSession(session)

        scope.launch {
            val video = controller.state.map { listOf(it.key, it.info, it.durationSeconds, it.isLive, it.isSeekable) }.distinctUntilChanged()
            combine(video, controller.expected) { _, _ -> }.collect { sessionPlayer.refresh() }
        }
        scope.launch {
            val language = snapshotFlow { Translations.catalog.locale }
            combine(controller.mediaActions, controller.settingsChanges, language) { actions, settings, _ -> buttons(actions, settings.mediaButtons) }
                .collect { buttons ->
                    sessionPlayer.refresh()
                    session.setMediaButtonPreferences(buttons)
                }
        }
    }

    override fun onGetSession(controllerInfo: ControllerInfo): MediaSession? = session

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action
        if (action != null && action.startsWith(ACTION_CONTROL)) {
            when (val name = action.removePrefix(ACTION_CONTROL)) {
                PLAY -> controller.play()
                PAUSE -> controller.pauseByControls()
                else -> MediaAction.entries.firstOrNull { it.id == name }?.let(controller::perform)
            }
            return START_NOT_STICKY
        }
        super.onStartCommand(intent, flags, startId)
        // The video that played is gone with the process, so there is nothing to start again for.
        return START_NOT_STICKY
    }

    /** Swiping the app away ends playback. The launcher icon and a few others open in a task of their own, which goes right away and changes nothing. */
    override fun onTaskRemoved(rootIntent: Intent?) {
        val opened = rootIntent?.component?.let { runCatching { packageManager.getActivityInfo(it, PackageManager.MATCH_DISABLED_COMPONENTS) }.getOrNull() }
        if (opened != null && opened.taskAffinity != applicationInfo.taskAffinity) return
        // A connected media controller keeps the service for longer.
        controller.onServiceEnded()
        stopSelf()
    }

    override fun onDestroy() {
        scope.cancel()
        // Another video can play already when the app itself ended the service.
        if (isStopping) isStopping = false else controller.onServiceDestroyed()
        session?.release()
        session = null
        super.onDestroy()
    }

    /** The user's buttons in the places that the video leaves free. */
    private fun buttons(available: Set<MediaAction>, wanted: List<String>): List<CommandButton> {
        val layout = MediaButtons.layout(MediaButtons.actions(wanted, available), available)
        return buildList {
            // Media3 adds the video's own buttons from the commands of the player.
            layout.previous?.takeIf { it != MediaAction.PREVIOUS }?.let { add(button(it, CommandButton.SLOT_BACK)) }
            layout.next?.takeIf { it != MediaAction.NEXT }?.let { add(button(it, CommandButton.SLOT_FORWARD)) }
            for ((index, action) in layout.extras.withIndex()) {
                add(button(action, if (index == 0) CommandButton.SLOT_BACK_SECONDARY else CommandButton.SLOT_FORWARD_SECONDARY, CommandButton.SLOT_OVERFLOW))
            }
        }
    }

    private fun button(action: MediaAction, vararg slots: Int): CommandButton {
        val look = MediaActionLook.of(action)
        return CommandButton.Builder(CommandButton.ICON_UNDEFINED)
            .setCustomIconResId(look.icon)
            .setDisplayName(PlayerPlatform.text(this, look.label))
            .setSessionCommand(SessionCommand(action.id, Bundle.EMPTY))
            .setSlots(*slots)
            .build()
    }

    private fun showPlayer(): PendingIntent = PendingIntent.getActivity(
        this, 100,
        Intent(this, MainActivity::class.java).setAction(ACTION_SHOW_PLAYER).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    private inner class Callback : MediaSession.Callback {
        override fun onConnect(session: MediaSession, controller: ControllerInfo): ConnectionResult {
            val commands = ConnectionResult.DEFAULT_SESSION_COMMANDS.buildUpon()
            for (action in MediaAction.entries) commands.add(SessionCommand(action.id, Bundle.EMPTY))
            return ConnectionResult.AcceptedResultBuilder(session).setAvailableSessionCommands(commands.build()).build()
        }

        override fun onCustomCommand(
            session: MediaSession, controller: ControllerInfo, customCommand: SessionCommand, args: Bundle,
        ): ListenableFuture<SessionResult> {
            MediaAction.entries.firstOrNull { it.id == customCommand.customAction }?.let(this@PlaybackService.controller::perform)
            return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
        }

        override fun onMediaButtonEvent(session: MediaSession, controllerInfo: ControllerInfo, intent: Intent): Boolean {
            // Headsets send these, while the notification has its own controller
            // and the system's controls call the player directly.
            if (session.isMediaNotificationController(controllerInfo)) return false
            val player = this@PlaybackService.controller
            val settings = player.settingsChanges.value
            if (settings.ignoresHeadphoneButtons) return true
            val key = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_KEY_EVENT, KeyEvent::class.java) ?: return false
            if (key.action != KeyEvent.ACTION_DOWN) return false
            val canSeek = settings.seeksWithHeadphoneButtons && player.mediaActions.value.containsAll(listOf(MediaAction.REWIND, MediaAction.FAST_FORWARD))
            return headset.onKey(key.keyCode, isRepeated = key.repeatCount > 0, canSeek)
        }
    }

    companion object {
        private const val TAG = "OpenTubeXPlayer"
        private const val ACTION_CONTROL = "org.opentubex.app.player.CONTROL."
        internal const val PLAY = "play"
        internal const val PAUSE = "pause"

        /**
         * Opens the app on the page that plays. Any app and web page can send this,
         * so the intent does not say which page that is.
         */
        const val ACTION_SHOW_PLAYER = "org.opentubex.app.player.SHOW"

        internal fun start(context: Context) {
            try {
                context.startService(Intent(context, PlaybackService::class.java))
            } catch (error: IllegalStateException) {
                // Android refuses this for an app in the background that has no service yet.
                Log.w(TAG, "The playback service did not start", error)
                PlayerController.get(context).onServiceRefused()
            }
        }

        /** Whether [stop] ended a service that Android has not destroyed yet. */
        private var isStopping = false

        internal fun stop(context: Context) {
            if (context.stopService(Intent(context, PlaybackService::class.java))) isStopping = true
        }

        /** An intent for a button outside of the app, such as in the Picture-in-Picture window. */
        internal fun control(context: Context, action: String): PendingIntent = PendingIntent.getService(
            context, action.hashCode(), Intent(context, PlaybackService::class.java).setAction(ACTION_CONTROL + action),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}

/** The icon and the text of a media button. */
internal class MediaActionLook private constructor(@DrawableRes val icon: Int, @StringRes val label: Int) {
    companion object {
        fun of(action: MediaAction) = when (action) {
            MediaAction.REWIND -> MediaActionLook(R.drawable.ic_media_rewind, R.string.media_rewind)
            MediaAction.FAST_FORWARD -> MediaActionLook(R.drawable.ic_media_fast_forward, R.string.media_fast_forward)
            MediaAction.PREVIOUS_CHAPTER -> MediaActionLook(R.drawable.ic_media_previous_chapter, R.string.media_previous_chapter)
            MediaAction.NEXT_CHAPTER -> MediaActionLook(R.drawable.ic_media_next_chapter, R.string.media_next_chapter)
            MediaAction.ENABLE_LOOP -> MediaActionLook(R.drawable.ic_media_loop, R.string.media_enable_loop)
            // Shows that the video loops, like a switch that is on.
            MediaAction.DISABLE_LOOP -> MediaActionLook(R.drawable.ic_media_loop_on, R.string.media_disable_loop)
            MediaAction.MARK -> MediaActionLook(R.drawable.ic_media_mark, R.string.media_mark)
            MediaAction.PREVIOUS -> MediaActionLook(R.drawable.ic_pip_previous, R.string.media_previous)
            MediaAction.NEXT -> MediaActionLook(R.drawable.ic_pip_next, R.string.media_next)
        }
    }
}
