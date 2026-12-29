package org.opentubex.app.shell.keys

import android.view.InputDevice
import android.view.MotionEvent
import org.opentubex.app.core.Settings

private val SPEEDS = 25f..300f

/** A turn of a mouse wheel or a touchpad's scroll, as far as the scroll speed setting makes it. */
internal fun MotionEvent.withScrollSpeed(): MotionEvent {
    if (actionMasked != MotionEvent.ACTION_SCROLL || !isFromSource(InputDevice.SOURCE_CLASS_POINTER)) return this
    val factor = Settings.get("scrollSpeed", 100f).coerceIn(SPEEDS) / 100
    if (factor == 1f) return this
    val pointer = MotionEvent.PointerProperties().also { getPointerProperties(0, it) }
    val coordinates = MotionEvent.PointerCoords().also { getPointerCoords(0, it) }
    for (axis in intArrayOf(MotionEvent.AXIS_VSCROLL, MotionEvent.AXIS_HSCROLL)) coordinates.setAxisValue(axis, coordinates.getAxisValue(axis) * factor)
    return MotionEvent.obtain(downTime, eventTime, action, 1, arrayOf(pointer), arrayOf(coordinates), metaState, buttonState, xPrecision, yPrecision, deviceId, edgeFlags, source, flags)
}
