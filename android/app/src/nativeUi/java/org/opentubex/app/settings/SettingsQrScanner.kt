package org.opentubex.app.settings

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.ImageFormat
import android.graphics.Matrix
import android.graphics.SurfaceTexture
import android.hardware.camera2.CameraAccessException
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.Image
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.util.Base64
import android.util.Log
import android.util.Size
import android.view.Surface
import android.view.TextureView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LifecycleStartEffect
import kotlin.math.max
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.design.*

@Serializable
private class PictureInput(val width: Int, val height: Int, val luminance: String)

/** Shows the camera until it sees a QR code. Pictures never leave the device: the core looks for the code in them. */
@Composable
internal fun QrScanner(onScan: (String) -> Unit, onUnavailable: () -> Unit) {
    val context = LocalContext.current
    val files = LocalSettingsScope.current.files
    val scan by rememberUpdatedState(onScan)
    val unavailable by rememberUpdatedState(onUnavailable)
    var allowed by remember { mutableStateOf(context.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) }
    LaunchedEffect(Unit) {
        if (allowed) return@LaunchedEffect
        if (files.ask(ActivityResultContracts.RequestPermission(), Manifest.permission.CAMERA)) allowed = true else unavailable()
    }
    Box(Modifier.fillMaxWidth(), Alignment.Center) {
        Box(Modifier.widthIn(max = 384.dp).fillMaxWidth().aspectRatio(1f).clip(Otx.shapes.extraLarge).background(Color.Black), Alignment.Center) {
            if (!allowed) return@Box
            val tasks = rememberCoroutineScope()
            val view = remember { TextureView(context) }
            LifecycleStartEffect(view) {
                val camera = QrCamera(context, view, tasks, { scan(it) }, { unavailable() })
                camera.start()
                onStopOrDispose { camera.stop() }
            }
            AndroidView({ view }, Modifier.fillMaxSize())
        }
    }
}

/** The back camera with a preview, and the brightness of its pictures for the search. */
private class QrCamera(
    private val context: Context,
    private val view: TextureView,
    private val scope: CoroutineScope,
    private val onScan: (String) -> Unit,
    private val onError: () -> Unit,
) : TextureView.SurfaceTextureListener {
    private val manager = context.getSystemService(CameraManager::class.java)
    private val thread = HandlerThread("qr-camera").apply { start() }
    private val handler = Handler(thread.looper)
    private var device: CameraDevice? = null
    private var reader: ImageReader? = null
    private var search: Job? = null
    private var previewSize = Size(1280, 720)
    private var sensorOrientation = 90
    @Volatile private var stopped = false

    fun start() {
        if (view.isAvailable) open() else view.surfaceTextureListener = this
    }

    fun stop() {
        stopped = true
        view.surfaceTextureListener = null
        search?.cancel()
        // On the camera's own thread, so that nothing uses them any more.
        handler.post {
            device?.close()
            reader?.close()
            thread.quitSafely()
        }
    }

    @SuppressLint("MissingPermission") // [QrScanner] asked for it.
    private fun open() {
        try {
            val cameras = manager.cameraIdList.associateWith(manager::getCameraCharacteristics)
            val id = cameras.keys.minByOrNull { FACINGS.indexOf(cameras.getValue(it).get(CameraCharacteristics.LENS_FACING)).let { rank -> if (rank < 0) FACINGS.size else rank } } ?: return fail(null)
            val traits = cameras.getValue(id)
            val sizes = traits.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP) ?: return fail(null)
            sensorOrientation = traits.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 90
            previewSize = sizes.getOutputSizes(SurfaceTexture::class.java).closestTo(1280 * 720)
            val picture = sizes.getOutputSizes(ImageFormat.YUV_420_888).closestTo(640 * 480)
            reader = ImageReader.newInstance(picture.width, picture.height, ImageFormat.YUV_420_888, 2).apply { setOnImageAvailableListener({ take(it) }, handler) }
            arrange()
            manager.openCamera(id, object : CameraDevice.StateCallback() {
                override fun onOpened(camera: CameraDevice) {
                    device = camera
                    if (stopped) camera.close() else preview(camera)
                }
                override fun onDisconnected(camera: CameraDevice) {
                    camera.close()
                    fail(null)
                }
                override fun onError(camera: CameraDevice, error: Int) {
                    camera.close()
                    fail(null)
                }
            }, handler)
        } catch (error: CameraAccessException) {
            fail(error)
        } catch (error: SecurityException) {
            fail(error)
        }
    }

    private fun preview(camera: CameraDevice) {
        val texture = view.surfaceTexture ?: return
        texture.setDefaultBufferSize(previewSize.width, previewSize.height)
        val surface = Surface(texture)
        val pictures = reader!!.surface
        try {
            val request = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                addTarget(surface)
                addTarget(pictures)
                set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
            }.build()
            @Suppress("DEPRECATION") // The one that replaces it needs Android 9.
            camera.createCaptureSession(listOf(surface, pictures), object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(session: CameraCaptureSession) {
                    if (stopped) return
                    try {
                        session.setRepeatingRequest(request, null, handler)
                    } catch (error: CameraAccessException) {
                        fail(error)
                    } catch (error: IllegalStateException) {
                        // Closed in the meantime.
                        Log.d(TAG, "The camera closed early", error)
                    }
                }
                override fun onConfigureFailed(session: CameraCaptureSession) = fail(null)
            }, handler)
        } catch (error: CameraAccessException) {
            fail(error)
        }
    }

    /** Hands one picture at a time to the core, and skips those that come meanwhile. */
    private fun take(reader: ImageReader) {
        val image = reader.acquireLatestImage() ?: return
        if (stopped || search?.isActive == true) return image.close()
        val input = image.use { PictureInput(it.width, it.height, Base64.encodeToString(it.luminance(), Base64.NO_WRAP)) }
        search = scope.launch {
            val code = try {
                withContext(Dispatchers.Default) { Core.call<PictureInput, String?>("settings.readQrCode", input) }
            } catch (error: CoreException) {
                null
            }
            if (code != null && !stopped) {
                stopped = true
                onScan(code)
            }
        }
    }

    private fun fail(error: Exception?) {
        if (error != null) Log.w(TAG, "The camera is unavailable", error)
        if (!stopped) scope.launch { onError() }
    }

    /**
     * Fills the view without distortion. A [TextureView] stretches the picture to
     * its own size, and only turns it upright for the device's natural position.
     */
    private fun arrange() = view.post {
        val rotation = when (view.display?.rotation) { Surface.ROTATION_90 -> 90; Surface.ROTATION_180 -> 180; Surface.ROTATION_270 -> 270; else -> 0 }
        val upright = if (sensorOrientation % 180 == 0) previewSize else Size(previewSize.height, previewSize.width)
        val shown = if (rotation % 180 == 0) upright else Size(upright.height, upright.width)
        val width = view.width.toFloat()
        val height = view.height.toFloat()
        val scale = max(width / shown.width, height / shown.height)
        view.setTransform(Matrix().apply {
            postScale(upright.width * scale / width, upright.height * scale / height, width / 2, height / 2)
            postRotate(-rotation.toFloat(), width / 2, height / 2)
        })
    }

    override fun onSurfaceTextureAvailable(surface: SurfaceTexture, width: Int, height: Int) = open()
    override fun onSurfaceTextureSizeChanged(surface: SurfaceTexture, width: Int, height: Int) { arrange() }
    override fun onSurfaceTextureDestroyed(surface: SurfaceTexture) = true
    override fun onSurfaceTextureUpdated(surface: SurfaceTexture) {}

    private companion object {
        const val TAG = "OpenTubeXSettings"
        val FACINGS = listOf(CameraCharacteristics.LENS_FACING_BACK, CameraCharacteristics.LENS_FACING_EXTERNAL, CameraCharacteristics.LENS_FACING_FRONT)

        fun Array<Size>.closestTo(pixels: Int): Size = minBy { kotlin.math.abs(it.width * it.height - pixels) }

        /** The first plane without the padding at the end of its rows. */
        fun Image.luminance(): ByteArray {
            val plane = planes[0]
            val buffer = plane.buffer
            val bytes = ByteArray(width * height)
            for (row in 0 until height) {
                buffer.position(row * plane.rowStride)
                if (plane.pixelStride == 1) buffer.get(bytes, row * width, width)
                else for (column in 0 until width) bytes[row * width + column] = buffer.get(row * plane.rowStride + column * plane.pixelStride)
            }
            return bytes
        }
    }
}
