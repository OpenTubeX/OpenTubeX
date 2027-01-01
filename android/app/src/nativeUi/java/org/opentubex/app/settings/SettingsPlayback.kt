package org.opentubex.app.settings

import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import org.opentubex.app.SettingsSystem
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.*
import org.opentubex.app.design.BoxWithConstraints
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState

// --- Captions

@Immutable
@Serializable
private class CaptionState(val values: JsonObject, val defaults: JsonObject, val isDefault: Boolean)

@Serializable
private class CaptionChange(val setting: String, val value: JsonElement)

/** The captions tab, whose sample stays in view while its look changes. */
@Composable
internal fun captionItems(tab: SettingsTree.Tab): List<PageItem> {
    val states = SettingsPages.states ?: return emptyList()
    val actions = LocalSettingsScope.current.actions
    val state = rememberSlice<CaptionState>("settings.captions").value
    // What a slider passes over while it is dragged.
    val preview = remember { mutableStateOf<Pair<String, JsonElement>?>(null) }
    val rows = tab.sections.first().rows
    val shown = remember(state, preview.value) { state?.values.orEmpty() + listOfNotNull(preview.value) }
    return pageItems {
        pinned("caption sample") { CaptionSample(shown) }
        var group: String? = null
        for (row in rows) {
            if (row.id in states.hidden || row.id == "resetCaptionSettings") continue
            val heading = row.groupTitleKey
            if (heading != null && heading != group) card("group $heading", "group", divided = false) { GroupHeading(t(heading), null) }
            group = heading
            if (row.jsonKey == null) row(row)
            else if (state != null) row(row) { CaptionRow(row, state, { preview.value = it }) { value -> preview.value = null; actions.run { tell("settings.changeCaption", CaptionChange(row.jsonKey, value)) } } }
        }
        val reset = rows.find { it.id == "resetCaptionSettings" }
        if (reset != null && state != null) row(reset) {
            Box(Modifier.fillMaxWidth().padding(vertical = 5.dp), Alignment.Center) {
                FtButton(reset.label(), { actions.run { tell("settings.resetCaptions") } }, icon = reset.icon, enabled = !state.isDefault)
            }
        }
    }
}

@Composable
private fun CaptionRow(row: SettingsRow, state: CaptionState, onPreview: (Pair<String, JsonElement>?) -> Unit, onChange: (JsonElement) -> Unit) {
    val key = row.jsonKey!!
    val value = state.values[key] ?: JsonNull
    val default = state.defaults[key] ?: JsonNull
    val marks = RowMarks(row.settings, value != default) { onChange(default) }
    RowFrame(row, marks = marks, control = { modifier ->
        if (row.control == "slider") {
            // An opacity that is not set follows the background color.
            val current = value.number ?: if (state.values["backgroundColor"]?.text.isNullOrEmpty()) 0.8f else 1f
            FtSlider(
                row.label(), current, { onChange(numberValue(it)) }, row.min..row.max, row.step, modifier.padding(vertical = 5.dp), onPreview = { onPreview(key to numberValue(it)) },
                format = { row.format(it) }, showsLabel = false,
            )
        } else {
            val offered = row.options.map { it.toSelectOption(row) }
            // Values that older versions offered stay as they are until another is chosen.
            val options = if (offered.any { it.value == value }) offered else offered + SelectOption(value, value.number?.let { "${(it * 100).toInt()}%" } ?: value.text, color = parseHexColor(value.text))
            FtSelect(row.label(), options, value, onChange, modifier, showsLabel = false)
        }
    })
}

/** A line of captions over an example, with the chosen look. */
@Composable
private fun CaptionSample(settings: Map<String, JsonElement>) {
    fun text(key: String) = settings[key]?.text.orEmpty()
    val opacity = settings["fontOpacity"]?.number ?: 1f
    val color = (parseHexColor(text("fontColor")) ?: Color.White).copy(alpha = opacity)
    val background = text("backgroundColor")
    val area = text("positionArea").ifEmpty { "DEFAULT" }.let { if (it == "DEFAULT") "BOTTOM_CENTER" else it }
    val vertical = if (area.startsWith("TOP")) -1f else if (area.startsWith("BOTTOM")) 1f else 0f
    val horizontal = if (area.endsWith("LEFT")) -1f else if (area.endsWith("RIGHT")) 1f else 0f
    val size = 20f * (settings["fontScaleFactor"]?.number ?: 1f)
    val family = when (text("fontFamily")) {
        "MONOSPACED_SERIF" -> SERIF_MONOSPACE
        "PROPORTIONAL_SERIF" -> FontFamily.Serif
        "MONOSPACED_SANS_SERIF" -> FontFamily.Monospace
        "PROPORTIONAL_SANS_SERIF" -> FontFamily.SansSerif
        else -> Otx.type.family
    }
    Box(
        Modifier.fillMaxWidth().height((Otx.window.height * 0.3f).coerceIn(96.dp, 240.dp)).background(Brush.linearGradient(listOf(Color(0xFF576574), Color(0xFF222F3E))), Otx.shapes.medium),
        Alignment.Center,
    ) {
        // Like the captions of a video, which keep 5% of its size from its edges.
        Box(Modifier.fillMaxSize(0.9f), androidx.compose.ui.BiasAlignment(horizontal, vertical)) {
            CaptionText(
                t("Video.Player.Caption Appearance.Sample"), TextStyle(color, size.sp, lineHeight = (size * 1.4f).sp, fontFamily = family, textAlign = TextAlign.Center), text("characterEdgeStyle"),
                Modifier.background((parseHexColor(background) ?: Color.Black).copy(alpha = settings["backgroundOpacity"]?.number ?: if (background.isEmpty()) 0.8f else 1f), Otx.shapes.extraSmall),
            )
        }
    }
}

private val SERIF_MONOSPACE = FontFamily(android.graphics.Typeface.create("serif-monospace", android.graphics.Typeface.NORMAL))

/** The edge styles are shadows around the text, whose sizes are shares of the font size. */
@Composable
private fun CaptionText(text: String, style: TextStyle, edge: String, modifier: Modifier) {
    val opacity = style.color.alpha
    val dark = Color(0xFF222222).copy(alpha = opacity)
    val light = Color(0xFFCCCCCC).copy(alpha = opacity)
    // Offsets and blurs in 1/32 of the font size
    val shadows = when (edge) {
        "DROP_SHADOW" -> listOf(3f, 4f, 5f).map { Triple(2f, it, dark) }
        "RAISED" -> listOf(1f, 2f, 3f).map { Triple(it, 0f, dark) }
        "DEPRESSED" -> listOf(Triple(1f, 0f, light), Triple(-1f, 0f, dark))
        "OUTLINE" -> List(5) { Triple(0f, 2f, dark) }
        else -> emptyList()
    }
    val unit = with(androidx.compose.ui.platform.LocalDensity.current) { style.fontSize.toPx() } / 32
    Box(modifier) {
        for ((offset, blur, color) in shadows) {
            // Android gives an opaque shadow the alpha of its text, which must not show here.
            val shadow = Shadow(color.copy(alpha = color.alpha.coerceAtMost(0.99f)), Offset(offset * unit, offset * unit), (blur * unit).coerceAtLeast(0.01f))
            Text(text, Modifier.matchParentSize(), style = style.copy(color = Color.Black.copy(alpha = 0.01f), shadow = shadow))
        }
        Text(text, style = style)
    }
}

// --- Quick speeds

@Immutable
@Serializable
private class QuickSpeeds(val speeds: List<QuickSpeed>, val canAdd: Boolean, val isDefault: Boolean)

@Immutable
@Serializable
private data class QuickSpeed(val id: String, val speed: Double, val name: String = "", val automaticName: String = "")

@Serializable
private class SpeedChange(val id: String, val speed: String? = null, val name: String? = null)

@Serializable
private class SpeedId(val id: String)

@Serializable
private class SpeedOrder(val order: List<String>)

/** The buttons of the quick speed bar. */
@Composable
internal fun QuickSpeedsPage() {
    val actions = LocalSettingsScope.current.actions
    val state = rememberSlice<QuickSpeeds>("settings.quickSpeeds").value ?: return
    var speeds by remember(state) { mutableStateOf(state.speeds) }
    val scroll = rememberLazyListState()
    val dragging = rememberReorderableLazyListState(scroll) { from, to ->
        val start = speeds.indexOfFirst { it.id == from.key }
        val end = speeds.indexOfFirst { it.id == to.key }
        if (start >= 0 && end >= 0) speeds = speeds.toMutableList().apply { add(end, removeAt(start)) }
    }
    val announce = rememberMoveAnnouncer()
    fun save(id: String) {
        if (speeds == state.speeds) return
        val moved = speeds.first { it.id == id }
        val order = speeds.map { it.id }
        actions.run({ speeds = state.speeds }) {
            tell("settings.moveQuickSpeed", SpeedOrder(order))
            announce(moved.name.ifEmpty { moved.automaticName }, order.indexOf(id), order.size)
        }
    }
    // The handles keep the callbacks that they began with, from before the last move.
    val drop by rememberUpdatedState { id: String -> save(id) }
    val keys = "Settings.Player Settings"
    val highlight = LocalHighlight.current?.takeIf { it.key == "quickPlaybackSpeedBarOptions" }
    if (highlight != null) RevealHighlight()
    BoxWithConstraints(Modifier.fillMaxSize().imePadding(), Alignment.TopCenter) {
        val isNarrow = maxWidth <= 560.dp
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            val add = t("$keys.Add Playback Speed")
            val reset = t("$keys.Reset Quick Playback Speed Bar")
            FtButtonGroup(
                Modifier.widthIn(max = 840.dp).fillMaxWidth().padding(start = 20.dp, top = 28.dp, end = 20.dp, bottom = 8.dp)
                    .highlight(highlight != null && highlight.label != add && highlight.label != reset, radius = 20.dp),
                gap = 10.dp, spreads = true,
            ) {
                FtButton(add, { actions.run { tell("settings.addQuickSpeed") } }, Modifier.highlight(highlight?.label == add, gap = 1.dp, radius = 20.dp), icon = "plus", enabled = state.canAdd)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    FtButton(reset, { actions.run { tell("settings.resetQuickSpeeds") } }, Modifier.highlight(highlight?.label == reset, gap = 1.dp, radius = 20.dp), icon = "arrow-rotate-left", enabled = !state.isDefault)
                    MarkedLabel("", Otx.type.body, marks = RowMarks(listOf("quickPlaybackSpeedBarOptions"), isChanged = false) {})
                }
            }
            LazyColumn(
                Modifier.fillMaxSize().ftScrollbar(scroll), scroll, PaddingValues(20.dp, 8.dp, 20.dp, 16.dp + LocalPageInsets.current.calculateBottomPadding()),
                verticalArrangement = Arrangement.spacedBy(12.dp), horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                itemsIndexed(speeds, { _, speed -> speed.id }, { _, _ -> "speed" }) { index, speed ->
                    fun move(by: Int) {
                        speeds = speeds.toMutableList().apply { add(index + by, removeAt(index)) }
                        save(speed.id)
                    }
                    ReorderableItem(dragging, speed.id, Modifier.widthIn(max = 800.dp)) { isDragging ->
                        val shape = Otx.shapes.medium
                        Column(
                            Modifier.fillMaxWidth().then(if (isDragging) Modifier.shadow(6.dp, shape) else Modifier).cardBackground(shape).border(lineWidth(1.dp), Otx.colors.border, shape).padding(start = 13.dp, top = 13.dp, end = 9.dp, bottom = 13.dp),
                            Arrangement.spacedBy(9.dp),
                        ) {
                            val value: @Composable (Modifier) -> Unit = { SpeedField(speed, it.outlineBounds()) }
                            // Their touch targets overlap, as the buttons are smaller.
                            val buttons = @Composable { Row(horizontalArrangement = Arrangement.spacedBy((-8).dp)) {
                                FtIconButton("arrow-up", t("Home Page.Move section up", "section" to speed.automaticName), { move(-1) }, enabled = index > 0)
                                FtIconButton("arrow-down", t("Home Page.Move section down", "section" to speed.automaticName), { move(1) }, enabled = index < speeds.lastIndex)
                                FtIconButton("trash", t("Delete"), { actions.run { tell("settings.removeQuickSpeed", SpeedId(speed.id)) } }, enabled = speeds.size > 1, tint = Otx.colors.destructive)
                            } }
                            Row(Modifier.heightIn(min = 45.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                                Box(Modifier.size(40.dp).draggableHandle(onDragStopped = { drop(speed.id) }), Alignment.Center) { FtIcon("bars", t("$keys.Reorder Playback Speed"), Modifier.size(19.2.dp), Otx.colors.textTertiary) }
                                SpeedName(speed, Modifier.weight(1f))
                                if (!isNarrow) {
                                    value(Modifier.width(160.dp))
                                    buttons()
                                }
                            }
                            if (isNarrow) Row(verticalAlignment = Alignment.CenterVertically) {
                                value(Modifier.weight(1f))
                                buttons()
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SpeedName(speed: QuickSpeed, modifier: Modifier) = Row(modifier, Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
    val actions = LocalSettingsScope.current.actions
    var isNaming by remember { mutableStateOf(false) }
    val keys = "Settings.Player Settings"
    if (isNaming) {
        var isOnReset by remember { mutableStateOf(false) }
        var isFocused by remember { mutableStateOf(false) }
        var wasOnReset by remember { mutableStateOf(false) }
        // Leaving the field saves the name and closes the editor. Leaving the button only has to close it.
        LaunchedEffect(isOnReset, isFocused) {
            if (wasOnReset && !isFocused) isNaming = false
            wasOnReset = isOnReset
        }
        Row(Modifier.weight(1f).onFocusChanged { isFocused = it.hasFocus }, Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
            CommitField(speed.name, t("$keys.Playback Speed Name"), Modifier.weight(1f).outlineBounds(), placeholder = speed.automaticName, icon = "font") { name ->
                // The field also commits as it goes, which must not undo the reset.
                if (!isNaming) return@CommitField
                // Keys that move on to the button beside it still have to find it there.
                isNaming = isOnReset
                if (name != speed.name) actions.run { tell("settings.changeQuickSpeed", SpeedChange(speed.id, name = name)) }
            }
            FtIconButton("arrow-rotate-left", t("$keys.Use Automatic Playback Speed Name"), {
                isNaming = false
                actions.run { tell("settings.changeQuickSpeed", SpeedChange(speed.id, name = "")) }
            }, Modifier.onFocusChanged { isOnReset = it.isFocused })
        }
    } else {
        Text(speed.name.ifEmpty { speed.automaticName }, Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.plain.copy(fontWeight = FontWeight.Medium))
        FtIconButton("pen-to-square", t("$keys.Edit Playback Speed Name"), { isNaming = true })
    }
}

@Composable
private fun SpeedField(speed: QuickSpeed, modifier: Modifier) {
    val actions = LocalSettingsScope.current.actions
    CommitField(
        numberValue(speed.speed.toFloat()).content, t("Settings.Player Settings.Playback Speed"), modifier, KeyboardOptions(keyboardType = KeyboardType.Decimal),
        placeholder = t("Form Inputs.Example", "example" to "1.25"), icon = "gauge-high",
    ) { value -> actions.run { tell("settings.changeQuickSpeed", SpeedChange(speed.id, speed = value.replace(',', '.'))) } }
}

// --- Battery optimization

/** Android keeps the exemption and asks the user itself, so the row reads it again when they return. */
@Composable
internal fun BatteryExemptionRow(row: SettingsRow) {
    val activity = LocalActivity.current
    val context = LocalContext.current
    var isExempt by remember { mutableStateOf(SettingsSystem.isBatteryExempt(context)) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { isExempt = SettingsSystem.isBatteryExempt(context) }
    SwitchRow(row, isExempt, activity != null) { SettingsSystem.changeBatteryExemption(activity!!, it) }
}

// --- Google TV videos

/** Android installs and uninstalls the bridge app in its own dialogs, so the row reads it again when they close. */
@Composable
internal fun YouTubeBridgeRow(row: SettingsRow) {
    val activity = LocalActivity.current
    val context = LocalContext.current
    var isInstalled by remember { mutableStateOf(SettingsSystem.isYouTubeBridgeInstalled(context)) }
    var isAvailable by remember { mutableStateOf(SettingsSystem.isYouTubeBridgeAvailable(context)) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        isInstalled = SettingsSystem.isYouTubeBridgeInstalled(context)
        isAvailable = SettingsSystem.isYouTubeBridgeAvailable(context)
    }
    SwitchRow(row, isInstalled, activity != null && isAvailable) { SettingsSystem.changeYouTubeBridge(activity!!, it) }
}

// --- File names

@Serializable
private class PatternInput(val pattern: String)

@Serializable
private class NamePreview(val valid: Boolean, val name: String)

/** The name that a pattern gives a file, below its field. */
@Composable
internal fun FileNamePreview(setting: String, method: String) {
    val pattern = rememberValue(setting).value.text
    val preview by produceState<NamePreview?>(null, pattern) {
        value = try {
            Core.call<PatternInput, NamePreview>(method, PatternInput(pattern))
        } catch (error: CoreException) {
            null
        }
    }
    val shown = preview ?: return
    // What shows it brings the rest of the room.
    CenteredField(Modifier.padding(top = 10.dp, bottom = 10.dp + 8.dp * Otx.density)) {
        FtTextField(
            if (shown.valid) shown.name else "", {}, t("Form Inputs.Filename Preview"), icon = "file-image",
            supportingText = shown.name.takeUnless { shown.valid }, isError = !shown.valid, enabled = false,
        )
    }
}
