package org.opentubex.app.player.stage

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.SurfaceTexture
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.PixelCopy
import android.view.Surface
import android.view.SurfaceView
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.annotation.OptIn
import androidx.compose.ui.geometry.Rect
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import org.opentubex.app.design.BehindWindow

/**
 * What the player draws on.
 *
 * Usually that is one surface behind the whole interface, which never leaves its
 * place in the window. The page, the mini player and fullscreen cut a hole where
 * the video belongs (see [VideoPicture]) and tell this where it is. So the video
 * goes on without a gap while it moves between them, everything of the interface
 * can cover it, and the system shows it without another copy, also in HDR.
 *
 * A rotated, mirrored or gray video needs to be a part of the interface instead.
 * [Texture] draws it there, and hands the same buffers to the next place.
 */
@OptIn(UnstableApi::class)
object VideoSurface {
    enum class Kind { Surface, Texture, Sphere, None }

    private lateinit var player: () -> ExoPlayer
    private var view: SurfaceView? = null
    private var host: Activity? = null
    private var kind = Kind.None
    private val main = Handler(Looper.getMainLooper())

    /** Scales the frame that shows into [target]. False when there is none. */
    suspend fun copyInto(target: Bitmap): Boolean {
        if (kind == Kind.Texture) return Texture.shownIn?.takeIf(TextureView::isAvailable)?.getBitmap(target) != null
        val surface = view?.takeIf { kind == Kind.Surface }?.holder?.surface?.takeIf(Surface::isValid) ?: return false
        // Older versions wait for the copy inside of the request.
        return withContext(Dispatchers.Default) {
            suspendCancellableCoroutine { result ->
                try {
                    PixelCopy.request(surface, target, { code -> result.resume(code == PixelCopy.SUCCESS) }, main)
                } catch (gone: IllegalArgumentException) {
                    result.resume(false)
                }
            }
        }
    }

    internal fun start(player: () -> ExoPlayer) {
        this.player = player
    }

    /** Puts the surface behind the interface of an activity, before the first video, as the window changes with it. */
    fun attach(activity: Activity) {
        if (host === activity) return
        host?.let(::detach)
        host = activity
        val content = activity.findViewById<ViewGroup>(android.R.id.content)
        view = SurfaceView(activity).also { surface ->
            surface.visibility = View.GONE
            // It has nothing to say to screen readers, and never gets touches.
            surface.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            surface.pivotX = 0f
            surface.pivotY = 0f
            // At the left also in right-to-left languages, as its place counts from there.
            content.addView(surface, 0, FrameLayout.LayoutParams(BASE_WIDTH, BASE_HEIGHT, Gravity.TOP or Gravity.LEFT))
        }
        val shown = kind
        kind = Kind.None
        show(shown)
    }

    fun detach(activity: Activity) {
        if (host !== activity) return
        view?.let { surface ->
            player().clearVideoSurfaceView(surface)
            (surface.parent as? ViewGroup)?.removeView(surface)
        }
        view = null
        host = null
    }

    /** What the picture is shown with. */
    fun show(next: Kind) {
        if (kind == next) return
        val surface = view
        if (kind == Kind.Surface && surface != null) player().clearVideoSurfaceView(surface)
        if (kind == Kind.Texture) Texture.release()
        kind = next
        surface?.visibility = if (next == Kind.Surface) View.VISIBLE else View.GONE
        if (next == Kind.Surface && surface != null) {
            player().setVideoSurfaceView(surface)
            applyPlace(surface)
            // Compose can call this while the window is measured, which drops the request for a layout that the view needs to get its size.
            surface.post(surface::requestLayout)
        }
    }

    /** Moves the video, in pixels of the window. It may be larger than the hole that shows it. */
    fun moveTo(rect: Rect) {
        if (BehindWindow.place == rect) return
        BehindWindow.place = rect
        view?.let(::applyPlace)
    }

    /** Scaling the view moves the surface with the next frame, while a new size would restart it. */
    private fun applyPlace(surface: SurfaceView) {
        val place = BehindWindow.place
        if (place.isEmpty) return
        surface.translationX = place.left
        surface.translationY = place.top
        surface.scaleX = place.width / BASE_WIDTH
        surface.scaleY = place.height / BASE_HEIGHT
    }

    // Any size will do, as the place is set by scaling it.
    private const val BASE_WIDTH = 1280
    private const val BASE_HEIGHT = 720

    /** Buffers that move from one view of the interface to the next. */
    object Texture {
        private var texture: SurfaceTexture? = null
        private var output: Surface? = null
        internal var shownIn: TextureView? = null
        /** Called for each frame. */
        internal var onFrame: () -> Unit = {}

        fun create(activity: android.content.Context): TextureView = TextureView(activity).apply {
            isOpaque = false
            surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                override fun onSurfaceTextureAvailable(surface: SurfaceTexture, width: Int, height: Int) {
                    if (texture == null) use(surface)
                }
                override fun onSurfaceTextureSizeChanged(surface: SurfaceTexture, width: Int, height: Int) = Unit
                // The view gives up its buffers only when nothing else shows them.
                override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean = surface !== texture
                override fun onSurfaceTextureUpdated(surface: SurfaceTexture) = onFrame()
            }
        }

        private fun use(surface: SurfaceTexture) {
            texture = surface
            output = Surface(surface).also { player().setVideoSurface(it) }
        }

        fun showIn(view: TextureView) {
            shownIn = view
            val current = texture ?: return
            if (view.surfaceTexture !== current) view.setSurfaceTexture(current)
        }

        fun leave(view: TextureView) {
            if (shownIn === view) shownIn = null
        }

        internal fun release() {
            output?.let {
                player().clearVideoSurface(it)
                it.release()
            }
            output = null
            // A view that still shows it releases it itself.
            if (shownIn?.surfaceTexture !== texture) texture?.release()
            texture = null
        }
    }
}
