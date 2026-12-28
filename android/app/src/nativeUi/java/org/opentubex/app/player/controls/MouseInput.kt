package org.opentubex.app.player.controls

import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.isCtrlPressed
import androidx.compose.ui.input.pointer.isMetaPressed
import androidx.compose.ui.input.pointer.pointerInput
import kotlin.math.abs
import org.opentubex.app.core.Settings
import org.opentubex.app.player.model.PlayerModel

/** A touchpad scrolls in many small steps, of which only some may count. */
private const val SMALL_STEP = 1f
private const val SMALL_STEPS_EVERY_MS = 200L

/** What a mouse can do on the video, as tablets can have one: the wheel, and the pointer above it. */
internal fun Modifier.mouseInput(model: PlayerModel): Modifier = pointerInput(model) {
    awaitPointerEventScope {
        var lastStep = 0L
        var place = Offset.Unspecified
        while (true) {
            val event = awaitPointerEvent()
            // A click, which can hide the controls, ends with a move to the same place.
            if (event.type == PointerEventType.Release) place = event.changes.first().position
            val change = event.changes.firstOrNull { !it.isConsumed } ?: continue
            when (event.type) {
                PointerEventType.Scroll -> {
                    val delta = change.scrollDelta
                    if (delta.x == 0f && delta.y == 0f) continue
                    val changesSpeed = event.keyboardModifiers.isCtrlPressed || event.keyboardModifiers.isMetaPressed
                    val up = delta.y < 0 || delta.x > 0
                    val step: () -> Unit = when {
                        model.isVr(model.controller.state.value) -> continue
                        changesSpeed && Settings.get("videoPlaybackRateMouseScroll", false) -> ({ Shortcuts.stepSpeed(model, up) })
                        changesSpeed -> continue
                        Settings.get("videoSkipMouseScroll", false) && model.seeking.canSeek() -> ({ model.seeking.skip(if (up) model.seeking.skipSeconds else -model.seeking.skipSeconds) })
                        else -> continue
                    }
                    change.consume()
                    val isSmall = abs(delta.x) < SMALL_STEP && abs(delta.y) < SMALL_STEP
                    if (isSmall && change.uptimeMillis - lastStep < SMALL_STEPS_EVERY_MS) continue
                    lastStep = change.uptimeMillis
                    step()
                    model.controls.touch()
                }
                PointerEventType.Move -> if (change.type == PointerType.Mouse && !change.pressed && change.position != place) {
                    place = change.position
                    model.controls.show()
                }
            }
        }
    }
}
