package org.opentubex.app.design

import android.content.Context
import android.hardware.input.InputManager
import android.view.InputDevice
import android.view.WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
import android.view.WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.round
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.launch
import org.opentubex.app.core.t

/**
 * The question mark beside a label that needs an explanation. A tap opens the
 * [text], and a mouse only has to rest on it.
 */
@Composable
fun FtHelp(text: String, modifier: Modifier = Modifier) {
    var open by remember { mutableStateOf(false) }
    val interactions = remember { MutableInteractionSource() }
    FtInlineButton("circle-question", text, { open = true }, modifier, interactions = interactions) {
        HoverTooltip(text, interactions, rich = true)
    }
    if (open) {
        FtCompactSheet(text, { open = false }, showsHeader = false, maxWidth = 520.dp) { close ->
            Text(
                text,
                Modifier.weight(1f, fill = false).scrollsWithBar().padding(start = 24.dp, top = 24.dp, end = 24.dp),
                style = Otx.type.body,
            )
            Box(Modifier.fillMaxWidth().padding(16.dp), Alignment.Center) { FtButton(t("Close"), close, icon = "xmark", tone = Tone.Primary) }
        }
    }
}

/** What a mouse shows after resting on something for a moment, until it leaves or presses, or a key does. Put it into the box of the control. */
@Composable
fun HoverTooltip(text: String, interactions: InteractionSource, rich: Boolean = false) {
    // Hardly any device has a mouse, and lists have many controls.
    if (!Pointers.hasMouse) return
    val hovered by interactions.collectIsHoveredAsState()
    var visible by remember { mutableStateOf(false) }
    LaunchedEffect(hovered) {
        visible = false
        if (!hovered) return@LaunchedEffect
        val opens = launch {
            delay(500)
            visible = true
        }
        merge(interactions.interactions.filter { it is PressInteraction.Press }, KeyUse.presses()).first()
        opens.cancel()
        visible = false
    }
    if (visible) TooltipPopup(text, rich)
}

/**
 * Shows the whole [text] while a mouse rests on [content], which may cut it off, until the mouse leaves, presses or
 * scrolls, or a key is pressed. Null for a text without a tooltip. See src/renderer/helpers/titleTooltips.js.
 *
 * @param opensAbove as everything in the player does
 */
@Composable
fun TooltipArea(text: String?, modifier: Modifier = Modifier, opensAbove: Boolean = false, content: @Composable () -> Unit) {
    // Hardly any device has a mouse, and lists have many titles.
    val isActive = text != null && Pointers.hasMouse
    var place by remember(isActive) { mutableStateOf<Offset?>(null) }
    Box(if (isActive) modifier.pointerInput(Unit) { findRest { place = it } } else modifier, propagateMinConstraints = true) {
        content()
        if (text != null) place?.let { TooltipPopup(text, rich = false, it, opensAbove) }
    }
}

/** Finds where a mouse rests, and null once it no longer does. */
private suspend fun PointerInputScope.findRest(onChange: (Offset?) -> Unit) = coroutineScope {
    var wait: Job? = null
    var place = Offset.Zero
    awaitPointerEventScope {
        while (true) {
            val event = awaitPointerEvent(PointerEventPass.Initial)
            val pointer = event.changes.first()
            place = pointer.position
            when (event.type) {
                PointerEventType.Enter -> if (pointer.type == PointerType.Mouse) {
                    wait?.cancel()
                    wait = launch {
                        val opens = launch {
                            delay(500)
                            onChange(place)
                        }
                        KeyUse.presses().first()
                        opens.cancel()
                        onChange(null)
                    }
                }
                PointerEventType.Exit, PointerEventType.Press, PointerEventType.Scroll -> {
                    wait?.cancel()
                    onChange(null)
                }
            }
        }
    }
}

/** @param pointer where the mouse is on something that can be too large to center the tooltip on */
@Composable
private fun TooltipPopup(text: String, rich: Boolean, pointer: Offset? = null, opensAbove: Boolean = false) {
    val density = LocalDensity.current
    val position = remember(density, pointer, opensAbove) { TooltipPosition(density, pointer, opensAbove) }
    // The mouse goes through it to what it covers.
    Popup(position, properties = PopupProperties(FLAG_NOT_FOCUSABLE or FLAG_NOT_TOUCHABLE)) {
        GrayscaleWindow()
        val progress = remember { Animatable(0f) }
        LaunchedEffect(Unit) { progress.animateTo(1f, OtxMotion.fastSpatial()) }
        CompositionLocalProvider(LocalDensity provides density) {
            val colors = Otx.colors
            val shape = if (rich) Otx.shapes.medium else Otx.shapes.extraSmall
            Text(
                text,
                Modifier
                    // Room for the shadow
                    .padding(8.dp)
                    .graphicsLayer {
                        alpha = progress.value.coerceIn(0f, 1f)
                        scaleX = 0.8f + 0.2f * progress.value
                        scaleY = scaleX
                    }
                    .elevation(Elevation.Tooltip, shape)
                    .background(if (rich) colors.token("menu-container", colors.card) else colors.text, shape)
                    .widthIn(max = 320.dp)
                    .padding(horizontal = if (rich) 16.dp else 8.dp, vertical = if (rich) 12.dp else 4.dp),
                if (rich) colors.text else colors.background,
                style = if (rich) Otx.type.supporting else Otx.type.caption,
            )
        }
    }
}

/** Below or above what it describes or, on something large, the [pointer]. On its other side where that has no room, and inside of the window. */
private class TooltipPosition(private val density: Density, private val pointer: Offset?, private val opensAbove: Boolean) : PopupPositionProvider {
    override fun calculatePosition(anchorBounds: IntRect, windowSize: IntSize, layoutDirection: LayoutDirection, popupContentSize: IntSize): IntOffset = with(density) {
        val margin = 8.dp.roundToPx()
        val place = if (pointer == null || (anchorBounds.width <= 320.dp.roundToPx() && anchorBounds.height <= 64.dp.roundToPx())) anchorBounds
        else IntRect(anchorBounds.topLeft + pointer.round(), IntSize(0, 10.dp.roundToPx()))
        val x = (place.center.x - popupContentSize.width / 2).coerceIn(margin, (windowSize.width - popupContentSize.width - margin).coerceAtLeast(margin))
        val above = place.top - popupContentSize.height
        val hasRoomBelow = place.bottom + popupContentSize.height <= windowSize.height
        val y = if (if (opensAbove) above < 0 && hasRoomBelow else hasRoomBelow) place.bottom else above
        IntOffset(x, y)
    }
}

/** Whether something is connected that can rest on a control without touching it. */
internal object Pointers {
    var hasMouse by mutableStateOf(false)
        private set
    private var observes = false

    fun observe(context: Context) {
        if (observes) return
        observes = true
        val manager = context.applicationContext.getSystemService(InputManager::class.java) ?: return
        fun read() {
            hasMouse = manager.inputDeviceIds.any { id ->
                manager.getInputDevice(id)?.run { !isVirtual && supportsSource(InputDevice.SOURCE_MOUSE) } == true
            }
        }
        read()
        manager.registerInputDeviceListener(
            object : InputManager.InputDeviceListener {
                override fun onInputDeviceAdded(deviceId: Int) = read()
                override fun onInputDeviceRemoved(deviceId: Int) = read()
                override fun onInputDeviceChanged(deviceId: Int) = read()
            },
            null,
        )
    }
}
