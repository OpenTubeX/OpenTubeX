package org.opentubex.app.design

import android.content.Context
import android.database.ContentObserver
import android.os.Handler
import android.os.Looper
import android.provider.Settings.Global
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.MotionDurationScale

/**
 * The springs of the motion tokens in src/renderer/themes.css. Spatial springs
 * overshoot and suit position, size and shape. Effects springs do not, and suit
 * color and opacity. The animation speed setting applies to all of them through
 * [InterfaceMotion].
 */
object OtxMotion {
    fun <T> fastSpatial(): FiniteAnimationSpec<T> = spring(dampingRatio = 0.6f, stiffness = 840f)
    fun <T> defaultSpatial(): FiniteAnimationSpec<T> = spring(dampingRatio = 0.8f, stiffness = 350f)
    fun <T> slowSpatial(): FiniteAnimationSpec<T> = spring(dampingRatio = 0.8f, stiffness = 200f)
    fun <T> fastEffects(): FiniteAnimationSpec<T> = spring(dampingRatio = 1f, stiffness = 3800f)
    fun <T> defaultEffects(): FiniteAnimationSpec<T> = spring(dampingRatio = 1f, stiffness = 1360f)
    fun <T> slowEffects(): FiniteAnimationSpec<T> = spring(dampingRatio = 1f, stiffness = 800f)

    /** Sheets that enter from an edge follow this instead of a spring. */
    val sheetEasing: Easing = CubicBezierEasing(0.2f, 0f, 0f, 1f)
    fun <T> sheetEnter(): FiniteAnimationSpec<T> = tween(220, easing = sheetEasing)
    fun <T> sheetExit(): FiniteAnimationSpec<T> = tween(140, easing = sheetEasing)
}

/**
 * How fast the interface's animations run, from the animation speed and reduced
 * motion settings. The compositions that [setOtxContent] creates hand it to
 * every animation in them.
 */
internal object InterfaceMotion : MotionDurationScale {
    private var scale by mutableFloatStateOf(1f)
    override val scaleFactor: Float get() = scale

    fun update(speedPercent: Int, reduced: Boolean) {
        scale = if (reduced) 0f else 100f / speedPercent.coerceIn(25, 200)
    }
}

/** For indicators that show real time, such as countdowns: `withContext(RealTime) { … }`. */
object RealTime : MotionDurationScale {
    override val scaleFactor: Float get() = 1f
}

/** Whether the system asks apps not to animate. */
internal object SystemMotion {
    var isReduced by mutableStateOf(false)
        private set
    private var observes = false

    fun observe(context: Context) {
        if (observes) return
        observes = true
        val resolver = context.applicationContext.contentResolver
        fun read() {
            isReduced = Global.getFloat(resolver, Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
        }
        read()
        resolver.registerContentObserver(
            Global.getUriFor(Global.ANIMATOR_DURATION_SCALE), false,
            object : ContentObserver(Handler(Looper.getMainLooper())) {
                override fun onChange(selfChange: Boolean) = read()
            },
        )
    }
}
