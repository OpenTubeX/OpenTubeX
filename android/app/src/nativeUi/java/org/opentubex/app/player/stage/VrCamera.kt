package org.opentubex.app.player.stage

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.hardware.display.DisplayManager
import android.view.Display
import android.view.Surface
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.geometry.Offset
import kotlin.math.PI
import kotlin.math.acos
import kotlin.math.atan
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.tan
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** Where the viewer looks in a panorama. It moves like the one of Shaka Player's `VRManager`. */
class VrCamera {
    /**
     * In degrees.
     *
     * @param yaw to the right of the front
     * @param pitch above it
     * @param fieldOfView from the top to the bottom
     */
    data class View(val yaw: Float = 0f, val pitch: Float = 0f, val fieldOfView: Float = 75f)

    @Volatile var view = View()
        private set
    /** Whether the video only has a picture of the half in front, which the view then stays in. */
    @Volatile internal var isHalf = false
    /** The width of what one eye sees, by its height. */
    @Volatile private var aspectRatio = 16f / 9
    private var gliding: Job? = null

    /**
     * What a picture of this shape shows, by its height. The thread that draws asks for every picture. One that got
     * wider can show less of the half in front, so the view moves away from its edge.
     */
    fun viewFor(aspectRatio: Float): View {
        this.aspectRatio = aspectRatio
        return bounded(view)
    }

    /** The picture follows a finger that moved this far, in dp. */
    fun drag(way: Offset) = turn(-way.x * DRAG_SPEED * view.fieldOfView, way.y * DRAG_SPEED * view.fieldOfView)

    fun turn(right: Float, up: Float) = bounded(view).let { look(it.copy(yaw = it.yaw + right, pitch = it.pitch + up)) }

    /** @param closer how much further apart two fingers are, in dp */
    fun pinch(closer: Float) = bounded(view).let { look(it.copy(fieldOfView = (it.fieldOfView - closer * PINCH_SPEED).coerceIn(MIN_FIELD_OF_VIEW, MAX_FIELD_OF_VIEW))) }

    /** Goes on for a moment after a drag, at first at [speed], in dp per second. */
    fun glide(scope: CoroutineScope, speed: Offset) {
        gliding = scope.launch {
            var now = speed
            var last = withFrameNanos { it }
            while (now.getDistance() * DRAG_SPEED * view.fieldOfView > MIN_GLIDE) {
                val time = withFrameNanos { it }
                val seconds = min((time - last) / 1e9f, MAX_FRAME)
                last = time
                drag(now * seconds)
                now *= exp(-seconds / GLIDE_TIME)
            }
        }
    }

    /** @return whether it was still gliding */
    fun stop(): Boolean = (gliding?.isActive == true).also { gliding?.cancel() }

    fun reset() {
        stop()
        view = View()
    }

    private fun look(to: View) {
        view = bounded(to)
    }

    private fun bounded(to: View): View {
        if (!isHalf) return to.copy(pitch = to.pitch.coerceIn(-90f, 90f))
        // The corners are the farthest from the center of the view, and must not leave the picture.
        val top = tan(to.fieldOfView * RADIAN / 2)
        val reach = max(0f, PI.toFloat() / 2 - atan(hypot(top, top * aspectRatio)))
        val pitch = (to.pitch * RADIAN).coerceIn(-reach, reach)
        val cosine = cos(reach) / cos(pitch)
        val side = if (cosine < 1) acos(cosine) else 0f
        return to.copy(yaw = (to.yaw * RADIAN).coerceIn(-side, side) / RADIAN, pitch = pitch / RADIAN)
    }

    private companion object {
        const val RADIAN = PI.toFloat() / 180
        /** In fields of view per dp. */
        const val DRAG_SPEED = 0.6f / 75
        /** In degrees per dp. */
        const val PINCH_SPEED = 0.1f
        const val MIN_FIELD_OF_VIEW = 20f
        const val MAX_FIELD_OF_VIEW = 100f
        /** In seconds. */
        const val GLIDE_TIME = 0.3f
        const val MAX_FRAME = 0.1f
        /** In degrees per second. */
        const val MIN_GLIDE = 1f
    }
}

/** Looks around in a panorama as the device turns, from wherever that was at first. */
internal class DeviceTurns(context: Context, private val camera: VrCamera) : SensorEventListener {
    private val display = context.getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY)
    private val sensors = context.getSystemService(SensorManager::class.java)
    private var before: FloatArray? = null

    fun start() {
        val sensor = sensors.getDefaultSensor(Sensor.TYPE_GAME_ROTATION_VECTOR) ?: sensors.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR) ?: return
        sensors.registerListener(this, sensor, SensorManager.SENSOR_DELAY_GAME)
    }

    fun stop() {
        sensors.unregisterListener(this)
        before = null
    }

    override fun onSensorChanged(event: SensorEvent) {
        val now = FloatArray(9)
        SensorManager.getRotationMatrixFromVector(now, event.values)
        val before = before.also { before = now } ?: return
        // How far the device has turned around its own axes, which is little enough to add up.
        fun part(row: Int, column: Int) = (0..2).sumOf { (before[3 * it + row] * now[3 * it + column]).toDouble() }.toFloat()
        val x = (part(2, 1) - part(1, 2)) / 2
        val y = (part(0, 2) - part(2, 0)) / 2
        val z = (part(1, 0) - part(0, 1)) / 2
        val aroundUp = now[6] * x + now[7] * y + now[8] * z
        val aroundRight = when (display.rotation) {
            Surface.ROTATION_90 -> -y
            Surface.ROTATION_180 -> -x
            Surface.ROTATION_270 -> y
            else -> x
        }
        camera.turn(right = -Math.toDegrees(aroundUp.toDouble()).toFloat(), up = Math.toDegrees(aroundRight.toDouble()).toFloat())
    }

    override fun onAccuracyChanged(sensor: Sensor, accuracy: Int) {}
}
