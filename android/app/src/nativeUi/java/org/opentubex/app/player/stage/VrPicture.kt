package org.opentubex.app.player.stage

import android.view.Surface
import androidx.annotation.OptIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.video.spherical.SphericalGLSurfaceView
import org.opentubex.app.player.model.PlayerModel

/**
 * A panorama, which a finger or turning the device looks around in. The view
 * reads the shape of the picture from the video itself.
 */
@OptIn(UnstableApi::class)
@Composable
internal fun VrPicture(model: PlayerModel, projection: String?, isActive: Boolean, modifier: Modifier = Modifier) {
    if (!isActive) return
    SideEffect { VideoSurface.show(VideoSurface.Kind.Sphere) }
    var view by remember { mutableStateOf<SphericalGLSurfaceView?>(null) }
    // A new view looks to the front again.
    androidx.compose.runtime.key(model.vrRecenters) {
        AndroidView(
            { context ->
                SphericalGLSurfaceView(context).apply {
                    val player = model.controller.player
                    setDefaultStereoMode(if (projection == "VR180") C.STEREO_MODE_LEFT_RIGHT else C.STEREO_MODE_MONO)
                    setUseSensorRotation(false)
                    player.setVideoFrameMetadataListener(videoFrameMetadataListener)
                    player.setCameraMotionListener(cameraMotionListener)
                    addVideoSurfaceListener(object : SphericalGLSurfaceView.VideoSurfaceListener {
                        override fun onVideoSurfaceCreated(surface: Surface) = player.setVideoSurface(surface)
                        override fun onVideoSurfaceDestroyed(surface: Surface) = player.clearVideoSurface(surface)
                    })
                    onResume()
                }
            },
            modifier,
            onRelease = {
                it.onPause()
                view = null
            },
        ) { view = it }
    }
    // A viewer for each eye needs to know where the head turns.
    LaunchedEffect(view, model.isVrStereoscopic) { view?.setUseSensorRotation(model.isVrStereoscopic) }
    DisposableEffect(Unit) { onDispose { model.controller.player.clearVideoSurface() } }
}
