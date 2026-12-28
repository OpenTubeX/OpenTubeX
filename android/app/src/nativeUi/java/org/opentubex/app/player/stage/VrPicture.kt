package org.opentubex.app.player.stage

import android.view.Surface
import android.view.View
import androidx.annotation.OptIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.video.spherical.PanoramaView
import androidx.media3.exoplayer.video.spherical.SphericalGLSurfaceView
import org.opentubex.app.player.model.PlayerModel

/**
 * A panorama. The gestures of the player and turning the device look around in it.
 * The view reads the shape of the picture from the video itself.
 */
@OptIn(UnstableApi::class)
@Composable
internal fun VrPicture(model: PlayerModel, projection: String?, isActive: Boolean, modifier: Modifier = Modifier) {
    if (!isActive) return
    val camera = model.vrCamera
    val isStereoscopic = model.isVrStereoscopic
    SideEffect {
        VideoSurface.show(VideoSurface.Kind.Sphere)
        camera.isHalf = projection == "VR180"
    }
    AndroidView(
        { context ->
            val player = model.controller.player
            val listener = object : SphericalGLSurfaceView.VideoSurfaceListener {
                override fun onVideoSurfaceCreated(surface: Surface) = player.setVideoSurface(surface)
                override fun onVideoSurfaceDestroyed(surface: Surface) = player.clearVideoSurface(surface)
            }
            PanoramaView(context, camera, listener).apply {
                setDefaultStereoMode(if (projection == "VR180") C.STEREO_MODE_LEFT_RIGHT else C.STEREO_MODE_MONO)
                player.setVideoFrameMetadataListener(videoFrameMetadataListener)
                player.setCameraMotionListener(cameraMotionListener)
                // Keys and screen readers have the player itself for that.
                isFocusable = false
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                onResume()
            }
        },
        modifier,
        onRelease = PanoramaView::onPause,
    ) { it.setStereoscopic(isStereoscopic) }
    val context = LocalContext.current
    LifecycleStartEffect(camera) {
        val turns = DeviceTurns(context, camera).apply { start() }
        onStopOrDispose { turns.stop() }
    }
    DisposableEffect(Unit) { onDispose { model.controller.player.clearVideoSurface() } }
}
