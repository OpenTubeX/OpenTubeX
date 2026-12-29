package org.opentubex.app.player.engine.session

import android.app.Activity
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.pm.PackageManager
import android.graphics.Rect
import android.graphics.drawable.Icon
import android.os.Build
import android.util.Log
import android.util.Rational
import org.opentubex.app.PlayerPlatform
import org.opentubex.app.R
import org.opentubex.app.player.engine.PlayerController
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.engine.source.PlaybackFormat

/**
 * The activity as a Picture-in-Picture window. The activity calls [update]
 * whenever the state of the player or the place of the video changes, and
 * [onUserLeaveHint] from the method of the same name. While
 * `Activity.isInPictureInPictureMode` is true, it only shows the video.
 */
class PictureInPicture(private val activity: Activity, private val controller: PlayerController) {
    val isSupported = activity.packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)

    /** The app lock and casting keep the window from opening by itself. */
    var isBlocked = false
        set(value) {
            field = value
            update()
        }

    /** Where the video is in the activity's window, from which it moves into its own. */
    var videoBounds: Rect? = null
        set(value) {
            if (field == value) return
            field = value
            update()
        }

    /** Drawn once, as every change of the player sends them again. */
    private val icons = HashMap<Int, Icon>()

    private fun hasPicture(state: PlayerState) = state.key != null && state.format != PlaybackFormat.AUDIO && state.source?.isAudioFile != true && state.source?.audioOnly != true

    /** Whether the button for it makes sense for the current video. */
    fun isAvailable(state: PlayerState = controller.state.value) = isSupported && hasPicture(state)

    private fun entersByItself(state: PlayerState) =
        isAvailable(state) && !isBlocked && state.isPlaybackIntended && state.phase != PlayerState.Phase.ENDED && controller.settingsChanges.value.entersPictureInPicture

    fun update() {
        if (!isSupported || activity.isDestroyed) return
        try {
            activity.setPictureInPictureParams(params(controller.state.value))
        } catch (error: IllegalStateException) {
            Log.w(TAG, "Picture-in-Picture is not possible", error)
        }
    }

    /** Opens the window now. Returns false when the system does not allow it. */
    fun enter(): Boolean = isAvailable() && try {
        activity.enterPictureInPictureMode(params(controller.state.value))
    } catch (error: IllegalStateException) {
        // Android forbids it for some apps and in some states, such as a locked device.
        Log.w(TAG, "Picture-in-Picture is not possible", error)
        false
    }

    /** Before Android 12, the app has to open the window itself when the viewer leaves. */
    fun onUserLeaveHint() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S && entersByItself(controller.state.value)) enter()
    }

    private fun params(state: PlayerState): PictureInPictureParams {
        val builder = PictureInPictureParams.Builder()
            .setAspectRatio(aspectRatio(state.video))
            .setActions(actions(state))
        videoBounds?.let(builder::setSourceRectHint)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setAutoEnterEnabled(entersByItself(state)).setSeamlessResizeEnabled(true)
        }
        return builder.build()
    }

    private fun aspectRatio(video: PlayerState.VideoSize?): Rational {
        val size = video ?: return Rational(16, 9)
        return when {
            size.aspectRatio > MAX_ASPECT_RATIO -> Rational(239, 100)
            size.aspectRatio < 1 / MAX_ASPECT_RATIO -> Rational(100, 239)
            else -> Rational(size.width, size.height)
        }
    }

    private fun actions(state: PlayerState): List<RemoteAction> {
        val (before, after) = MediaButtons.pictureInPicture(controller.mediaActions.value, controller.settingsChanges.value.seeksInPictureInPicture)
        val toggle = if (state.isPlaybackIntended && state.phase != PlayerState.Phase.ENDED) {
            action(PlaybackService.PAUSE, R.drawable.ic_pip_pause, R.string.media_pause)
        } else {
            action(PlaybackService.PLAY, R.drawable.ic_pip_play, R.string.media_play)
        }
        return listOfNotNull(before?.let(::action), toggle, after?.let(::action)).take(activity.maxNumPictureInPictureActions)
    }

    private fun action(action: MediaAction) = MediaActionLook.of(action).let { action(action.id, it.icon, it.label) }

    private fun action(name: String, icon: Int, label: Int): RemoteAction {
        val title = PlayerPlatform.text(activity, label)
        return RemoteAction(icons.getOrPut(icon) { PlayerPlatform.pictureInPictureIcon(activity, icon) }, title, title, PlaybackService.control(activity, name))
    }

    private companion object {
        const val TAG = "OpenTubeXPlayer"
        /** What Android allows, in both directions. */
        const val MAX_ASPECT_RATIO = 2.39f
    }
}
