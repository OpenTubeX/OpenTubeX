package org.opentubex.app.settings

import android.os.Build
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonPrimitive
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t
import org.opentubex.app.design.*
import org.opentubex.app.design.ControlFillScope
import org.opentubex.app.design.RoundRipple
import org.opentubex.app.design.lineWidth

private const val DYNAMIC = "dynamic"
/** The accent color that stands for the wallpaper's. */
private const val WALLPAPER = "system"
private val THEME_SETTINGS = listOf("baseTheme", "systemLightTheme", "systemDarkTheme", "mainColor", "secColor", "materialSeedColor", "signalAccentColor")
private val supportsWallpaper = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S

@Immutable
@Serializable
internal class ThemeState(
    /** `system`, `light` or `dark` */
    val mode: String,
    val isDynamic: Boolean = false,
    val light: String,
    val dark: String,
    val customThemes: List<CustomThemeInfo> = emptyList(),
)

@Immutable
@Serializable
internal class CustomThemeInfo(val id: String, val value: String, val name: String, val isDark: Boolean)

/** What the custom theme editor offers. The gallery takes the built-in themes from it too. */
@Immutable
@Serializable
internal class ThemeEditorOptions(
    val colors: List<EditableColor>,
    val mainColorKeys: List<String>,
    val secondaryColorKeys: List<String>,
    val baseThemes: List<BaseTheme>,
)

@Immutable
@Serializable
internal class EditableColor(val key: String, val token: String, val label: String, val editable: Boolean, val blurs: Boolean)

@Immutable
@Serializable
internal class BaseTheme(val value: String, val label: String, val isDark: Boolean, val accents: String? = null)

@Serializable
private class ModeInput(val mode: String)

@Serializable
private class ThemeInput(val side: String, val theme: String)

@Composable
internal fun rememberThemeState() = rememberSlice<ThemeState>("settings.themes")

@Composable
internal fun rememberThemeOptions() = rememberCall<NoInput, ThemeEditorOptions>("settings.themeEditor", NoInput)

private fun ThemeState.nameOf(value: String, options: ThemeEditorOptions): String =
    options.baseThemes.find { it.value == value }?.label ?: customThemes.find { it.value == value }?.name.orEmpty()

private fun ThemeState.selected(side: String) = if (isDynamic) DYNAMIC else if (side == "light") light else dark

/** The kind of accent colors a theme takes. Its own wallpaper colors replace those of Dynamic colors. */
private fun ThemeEditorOptions.accentsOf(theme: String): String? =
    if (theme == DYNAMIC && supportsWallpaper) null else baseThemes.find { it.value == theme }?.accents

/** Corners of [radius] that spring to [pressed] for as long as a press lasts, like those of all controls. [pressed] follows the roundness setting here. */
@Composable
private fun pressedShape(interactions: InteractionSource, radius: Dp, pressed: Dp): Shape {
    val isPressed by interactions.collectIsPressedAsState()
    val corner by animateDpAsState(if (isPressed) pressed * Otx.shapes.roundness else radius, OtxMotion.fastSpatial())
    return RoundedCornerShape(corner.coerceAtLeast(0.dp))
}

// --- The row on the Appearance page

/** Shows the theme with its colors, and opens the gallery. */
@Composable
internal fun ThemeEntryRow(row: SettingsRow) {
    val place = LocalSettingsScope.current.place
    val state = rememberThemeState().value
    val options = rememberThemeOptions().value
    val changed = THEME_SETTINGS.any(SettingsPages::isChanged)
    val actions = LocalSettingsScope.current.actions
    val label = row.label()
    val interactions = remember { MutableInteractionSource() }
    val shape = pressedShape(interactions, 12.dp * Otx.shapes.roundness, 8.dp)
    Row(Modifier.fillMaxWidth().padding(top = 25.dp, bottom = 17.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Row(
            Modifier.weight(1f).clip(shape).border(lineWidth(1.dp), Otx.colors.token("input-border-color", Otx.colors.border), shape)
                .clickable(interactions, ripple(color = Otx.colors.text), role = Role.Button) { place.openSubpage(row.subpages.first().id) }.semantics { contentDescription = label }.padding(start = 9.dp, end = 13.dp, top = 9.dp, bottom = 9.dp),
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
        ) {
            val isNarrow = LocalCompactRows.current
            if (state != null) {
                val splits = state.mode == "system" && !state.isDynamic
                val dark = if (state.isDynamic) isSystemInDarkTheme() else state.mode == "dark"
                ThemePreview(
                    if (splits) state.light else state.selected(state.mode.takeIf { it != "system" } ?: "light"), dark,
                    Modifier.width(if (isNarrow) 56.dp else 80.dp).clip(Otx.shapes.small), darkTheme = state.dark.takeIf { splits },
                )
            }
            Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                Text(label, color = Otx.colors.textSecondary, style = Otx.type.plainSmall.copy(fontSize = 12.8.sp, lineHeight = 16.6.sp))
                if (state != null && options != null) {
                    if (state.mode == "system" && !state.isDynamic) {
                        val names = @Composable {
                            SummaryLine(state.nameOf(state.light, options), "sun")
                            SummaryLine(state.nameOf(state.dark, options), "moon")
                        }
                        if (isNarrow) names() else Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) { names() }
                    } else {
                        SummaryLine(state.nameOf(if (state.isDynamic) DYNAMIC else state.selected(state.mode), options), null)
                    }
                    ColorSummary(state, options, isNarrow)
                }
            }
            FtIcon("angle-right", null, Modifier.size(21.6.dp), Otx.colors.textTertiary)
        }
        // The button lines up with the fields around it, whether it has marks or not.
        Box(Modifier.width(40.dp)) { MarkIcons(RowMarks(THEME_SETTINGS, changed) { actions.reset(THEME_SETTINGS) }) }
    }
}

@Composable
private fun SummaryLine(name: String, icon: String?) = Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
    if (icon != null) FtIcon(icon, null, Modifier.size(19.2.dp), Otx.colors.textSecondary)
    Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.plain)
}

/** The accent colors that the shown themes use, with their names. */
@Composable
private fun ColorSummary(state: ThemeState, options: ThemeEditorOptions, isNarrow: Boolean) {
    val themes = when {
        state.isDynamic -> listOf(DYNAMIC)
        state.mode == "system" -> listOf(state.light, state.dark)
        else -> listOf(state.selected(state.mode))
    }
    val kinds = themes.mapNotNullTo(LinkedHashSet(), options::accentsOf)
    val entries = ArrayList<Pair<Color, String>>()
    if ("colors" in kinds) {
        val palette = rememberChoices("mainColor").value?.options.orEmpty()
        for (setting in listOf("mainColor", "secColor")) {
            val value = Settings.values[setting]
            palette.find { it.value == value }?.let { entries += (it.swatch?.let(::parseHexColor) ?: Color.Transparent) to it.label }
        }
    }
    for ((kind, setting) in listOf("material" to "materialSeedColor", "signal" to "signalAccentColor")) {
        if (kind !in kinds) continue
        val value = Settings.values[setting]?.text.orEmpty()
        val preset = SettingsTree.loaded?.row(setting)?.options?.find { it.value.text == value.lowercase() }
        entries += (if (value == WALLPAPER) wallpaperColor() else parseHexColor(value) ?: Color.Transparent) to (preset?.name() ?: value)
    }
    if (entries.isEmpty()) return
    // Below each other in a narrow row, like the names of the themes.
    FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(2.dp), maxItemsInEachRow = if (isNarrow) 1 else Int.MAX_VALUE) {
        for ((color, name) in entries) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Spacer(Modifier.size(11.2.dp).background(color, CircleShape).border(lineWidth(1.dp), Otx.colors.divider, CircleShape))
                Text(name, maxLines = 1, color = Otx.colors.textSecondary, overflow = TextOverflow.Ellipsis, style = Otx.type.plainSmall)
            }
        }
    }
}

@Composable
private fun wallpaperColor(): Color =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) Color(LocalContext.current.getColor(android.R.color.system_accent1_500)) else Otx.colors.primary

// --- The gallery

/** The lists of themes that searches lead to by their setting. */
private val THEME_SIDES = mapOf("systemLightTheme" to "light", "systemDarkTheme" to "dark")

/** The page with every theme and the colors that go with them. */
@Composable
internal fun ThemeGalleryPage() {
    val scope = LocalSettingsScope.current
    val state = rememberThemeState().value ?: return
    val options = rememberThemeOptions().value ?: return Box(Modifier.fillMaxSize(), Alignment.Center) { FtLoader() }
    val systemDark = isSystemInDarkTheme()
    // Starts with the theme that shows. Only the system's mode has both.
    var editing by remember { mutableStateOf(if (systemDark) "dark" else "light") }
    val highlight = LocalHighlight.current?.key
    LaunchedEffect(highlight) { THEME_SIDES[highlight]?.let { editing = it } }
    val side = if (state.mode == "system") editing else state.mode
    val selected = state.selected(side)
    fun select(theme: String) = scope.actions.run { tell("settings.selectTheme", ThemeInput(side, theme)) }

    // Dynamic colors follow the system, so both sides offer them.
    val builtIn = options.baseThemes.filter { it.value == DYNAMIC || it.isDark == (side == "dark") }
    val custom = state.customThemes.filter { it.isDark == (side == "dark") }
    BoxWithConstraints(Modifier.fillMaxSize(), Alignment.TopCenter) {
        // The outline of a chosen card reaches into the margin.
        val padding = 20.dp - CARD_OUTLINE
        val columns = (((maxWidth - 40.dp + 12.dp) / 188.dp).toInt()).coerceAtLeast(2)
        val isNarrow = maxWidth < 760.dp
        val scroll = rememberLazyGridState()
        if (highlight != null && highlight != WHOLE_PAGE) {
            LaunchedEffect(highlight) {
                // All of them are above the themes, and mostly in view.
                val index = if (highlight in THEME_SIDES || highlight == "createCustomTheme") 1 else 0
                scroll.scroll {}
                val shown = scroll.layoutInfo
                val isInView = shown.visibleItemsInfo.any { it.index == index && it.offset.y >= 0 && it.offset.y + it.size.height <= shown.viewportEndOffset }
                if (!isInView) scroll.animateScrollToItem(index)
            }
            RevealHighlight()
        }
        LazyVerticalGrid(
            GridCells.Fixed(columns), Modifier.fillMaxSize().ftScrollbar(scroll), scroll, contentPadding = pagePadding(padding, padding),
            horizontalArrangement = Arrangement.spacedBy(12.dp - CARD_OUTLINE * 2),
        ) {
            fun full(key: String, content: @Composable () -> Unit) = item(key, { GridItemSpan(maxLineSpan) }, key) { content() }
            full("header") {
                val accents = @Composable { AccentControls(options.accentsOf(selected)) }
                if (isNarrow) {
                    Column(verticalArrangement = Arrangement.spacedBy(21.dp - CARD_OUTLINE)) {
                        MarkedModePicker(state)
                        accents()
                    }
                } else {
                    Row(horizontalArrangement = Arrangement.spacedBy(32.dp), verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.width(544.dp)) { MarkedModePicker(state) }
                        Box(Modifier.weight(1f).padding(bottom = 28.dp)) { accents() }
                    }
                }
            }
            full("tabs") {
                val tabs = (if (state.mode == "system") listOf("light", "dark") else listOf(state.mode)).map {
                    Tab(
                        it, state.nameOf(state.selected(it), options), if (it == "light") "sun" else "moon",
                        overline = t("Settings.Theme Settings.${if (it == "light") "Light Theme" else "Dark Theme"}"),
                    )
                }
                Row(Modifier.fillMaxWidth().padding(start = CARD_OUTLINE, top = 24.dp, end = CARD_OUTLINE, bottom = 24.dp - CARD_OUTLINE), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                    Row(Modifier.weight(1f), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                        FtSegmentedTabs(
                            tabs, side, { editing = it }, Modifier.weight(1f, fill = false), wraps = true, stacked = false, keys = TabKeys.ChooseBeside,
                            tabModifier = { Modifier.highlight(highlight != null && THEME_SIDES[highlight] == it, gap = (-6).dp, radius = 24.dp) },
                        )
                        SettingsTree.loaded?.row(if (side == "light") "systemLightTheme" else "systemDarkTheme")?.let { MarkIcons(rememberMarks(it), keepsRoom = true) }
                    }
                    ThemeActions(isNarrow)
                }
            }
            if (custom.isNotEmpty()) full("built-in") { GalleryHeading(t("Settings.Theme Settings.Base Theme.Built-in Themes")) }
            items(builtIn, { "theme ${it.value}" }, contentType = { "theme" }) { theme ->
                ThemeCard(theme.value, theme.label, side == "dark", theme.value == selected, onEdit = null) { select(theme.value) }
            }
            if (custom.isNotEmpty()) full("custom") { GalleryHeading(t("Settings.Theme Settings.Base Theme.Custom Themes")) }
            items(custom, { "theme ${it.value}" }, contentType = { "theme" }) { theme ->
                ThemeCard(theme.value, theme.name, side == "dark", theme.value == selected, onEdit = { scope.place.openSubpage("custom-theme", theme.id) }) { select(theme.value) }
            }
        }
    }
}

@Composable
private fun GalleryHeading(text: String) =
    Text(text, Modifier.padding(start = CARD_OUTLINE, top = CARD_OUTLINE, bottom = 12.dp - CARD_OUTLINE).semantics { heading() }, Otx.colors.textSecondary, style = Otx.type.plain.copy(fontWeight = FontWeight.SemiBold))

@Composable
private fun ThemeActions(isNarrow: Boolean) {
    val place = LocalSettingsScope.current.place
    val discover = t("Theme Discovery.Discover Themes")
    val create = t("Settings.Theme Settings.Custom Theme.Create Custom Theme")
    val outline = Modifier.highlight(isHighlighted("createCustomTheme"), gap = 1.dp, radius = 24.dp)
    if (isNarrow) {
        FtButton({ place.openSubpage("discover-themes") }, Modifier.width(43.dp)) { FtButtonIcon("magnifying-glass", discover) }
        FtButton({ place.openSubpage("custom-theme") }, outline.width(43.dp)) { FtButtonIcon("palette", create) }
    } else {
        FtButtonGroup {
            FtButton(discover, { place.openSubpage("discover-themes") }, icon = "magnifying-glass")
            FtButton(create, { place.openSubpage("custom-theme") }, outline, icon = "palette")
        }
    }
}

/** The marks are beside the drawings, not beside their names. */
@Composable
private fun MarkedModePicker(state: ThemeState) = Row {
    Box(Modifier.weight(1f)) { ModePicker(state) }
    val row = SettingsTree.loaded?.row("baseTheme") ?: return@Row
    Box(Modifier.align(Alignment.CenterVertically).padding(start = 16.dp - CARD_OUTLINE, end = CARD_OUTLINE, bottom = 28.dp)) { MarkIcons(rememberMarks(row), keepsRoom = true) }
}

/** Whether the app follows the system, or is always light or dark. */
@Composable
internal fun ModePicker(state: ThemeState, nameStyle: TextStyle = Otx.type.plain) {
    val actions = LocalSettingsScope.current.actions
    val names = SettingsTree.loaded?.row("baseTheme")?.options.orEmpty()
    Box(Modifier.fillMaxWidth(), Alignment.Center) {
        Row(Modifier.widthIn(max = 544.dp).highlight(isHighlighted("baseTheme"), radius = 16.dp).selectableGroup(), Arrangement.spacedBy(12.dp - CARD_OUTLINE * 2)) {
            for (option in names) {
                val mode = option.value.text
                val light = if (state.isDynamic && mode == "system") DYNAMIC else state.light
                PreviewCard(
                    option.name(), mode == state.mode, false, Modifier.weight(1f),
                    { actions.run { tell("settings.selectThemeMode", ModeInput(mode)) } }, nameStyle,
                ) {
                    when {
                        mode != "system" -> ThemePreview(if (mode == "light") state.light else state.dark, mode == "dark", it)
                        state.isDynamic -> ThemePreview(light, false, it, darkTheme = DYNAMIC)
                        else -> ThemePreview(light, false, it, darkTheme = state.dark)
                    }
                }
            }
        }
    }
}

@Composable
private fun ThemeCard(theme: String, name: String, dark: Boolean, selected: Boolean, onEdit: (() -> Unit)?, onSelect: () -> Unit) = Column(Modifier.padding(bottom = 16.dp - CARD_OUTLINE)) {
    PreviewCard(name, selected, true, Modifier.fillMaxWidth(), onSelect) { ThemePreview(theme, dark, it) }
    if (onEdit != null) {
        FtButton(t("Edit"), onEdit, Modifier.align(Alignment.CenterHorizontally), "pen", ButtonVariant.Text, size = ButtonSize.ExtraSmall)
    }
}

/** How far the outline of a chosen card is around its drawing. */
private val CARD_OUTLINE = 5.dp

/** A drawing with its name, as one of several choices. */
@Composable
private fun PreviewCard(name: String, selected: Boolean, hasCheck: Boolean, modifier: Modifier, onSelect: () -> Unit, nameStyle: TextStyle = Otx.type.plain, preview: @Composable (Modifier) -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val shape = pressedShape(interactions, 12.dp * Otx.shapes.roundness, 8.dp)
    val outline = RoundedCornerShape(17.dp * Otx.shapes.roundness)
    Column(
        modifier.focusRing(interactions, 16.dp * Otx.shapes.roundness).selectable(selected, interactions, null, role = Role.RadioButton, onClick = onSelect),
        Arrangement.spacedBy(8.dp - CARD_OUTLINE), Alignment.CenterHorizontally,
    ) {
        Box(Modifier.then(if (selected) Modifier.border(3.dp, Otx.colors.primary, outline) else Modifier).padding(CARD_OUTLINE)) {
            preview(Modifier.clip(shape).border(lineWidth(1.dp), Otx.colors.divider, shape))
            if (selected && hasCheck) ControlFillScope {
                Box(Modifier.align(Alignment.TopEnd).padding(6.dp).size(24.dp).background(Otx.colors.primary, CircleShape), Alignment.Center) {
                    FtIcon("check", null, Modifier.size(19.2.dp), Otx.colors.onPrimary)
                }
            }
        }
        Text(name, textAlign = TextAlign.Center, style = nameStyle.copy(fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal))
    }
}

// --- Accent colors

@Composable
private fun AccentControls(kind: String?) = Box(Modifier.fillMaxWidth(), Alignment.Center) {
    // All of them take their room, so that choosing a theme never moves the gallery.
    for (each in listOf("colors", "material", "signal")) Box(if (each == kind) Modifier else Modifier.unplaced()) { AccentControl(each) }
}

/** Keeps the room of something that does not show and cannot be used. */
private fun Modifier.unplaced(): Modifier = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints)
    layout(placeable.width, placeable.height) {}
}

@Composable
private fun AccentControl(kind: String) {
    val tree = SettingsTree.loaded ?: return
    when (kind) {
        "colors" -> FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(10.dp)) {
            for (setting in listOf("mainColor", "secColor")) {
                val row = tree.row(setting) ?: continue
                val (value, options) = rememberSelect(row) ?: continue
                val actions = LocalSettingsScope.current.actions
                Row(Modifier.widthIn(max = 320.dp).highlight(isHighlighted(setting)), Arrangement.spacedBy(4.dp)) {
                    FtSelect(row.label(), options, value, { actions.change(row, it) }, Modifier.weight(1f), "palette", iconColor = if (setting == "mainColor") Otx.colors.primary else Otx.colors.accent)
                    BesideField { RowMarksOnly(row) }
                }
            }
        }
        "material" -> tree.row("materialSeedColor")?.let { AccentSwatches(it) }
        "signal" -> tree.row("signalAccentColor")?.let { AccentSwatches(it) }
    }
}

/** One accent color from a few presets, the wallpaper, or any other. */
@Composable
internal fun AccentSwatches(row: SettingsRow) {
    val actions = LocalSettingsScope.current.actions
    val value = rememberValue(row.settingId).value.text
    var picks by remember { mutableStateOf(false) }
    Box(Modifier.fillMaxWidth().padding(start = CARD_OUTLINE, top = 12.dp, end = CARD_OUTLINE, bottom = 8.dp), Alignment.Center) {
        Column(
            Modifier.widthIn(max = 640.dp).highlight(isHighlighted(row.id), gap = 2.dp, radius = 28.dp)
                .background(Otx.colors.token("md-sys-color-primary-container", Otx.colors.card), Otx.shapes.extraLarge).padding(24.dp),
            Arrangement.spacedBy(16.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                MarkedLabel(row.label(), Otx.type.plain, marks = rememberMarks(row), isNew = row.isNew, modifier = Modifier.weight(1f))
                Text(if (value == WALLPAPER) row.options.first { it.value.text == WALLPAPER }.name() else value, style = Otx.type.caption.copy(fontSize = 12.5.sp, fontFamily = FontFamily.Monospace))
            }
            val swatches = if (row.id == "materialSeedColor") rememberCall<NoInput, Map<String, MaterialSwatch>>("settings.materialSwatches", NoInput).value.orEmpty() else emptyMap()
            FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(8.dp)) {
                for (option in row.options) {
                    val color = option.value.text
                    if (color == WALLPAPER && !supportsWallpaper) continue
                    val solid = if (color == WALLPAPER) wallpaperColor() else parseHexColor(color) ?: continue
                    AccentSwatch(solid, option.name(), color == value.lowercase(), "wallpaper".takeIf { color == WALLPAPER }, swatches[color]) {
                        actions.change(row, JsonPrimitive(color))
                    }
                }
                CustomSwatch(if (value == WALLPAPER) wallpaperColor() else parseHexColor(value) ?: Color.Gray) { picks = true }
            }
        }
    }
    if (picks) {
        val before = remember { value }
        val wallpaper = wallpaperColor()
        var draft by remember { mutableStateOf<String?>(null) }
        // Each new color restyles the whole app, so a drag saves at a limited rate.
        LaunchedEffect(Unit) {
            androidx.compose.runtime.snapshotFlow { draft }.collect { color ->
                val next = color ?: before
                if (Settings.values[row.settingId]?.text == next) return@collect
                actions.change(row, JsonPrimitive(next))
                delay(150)
            }
        }
        val start = remember { if (before == WALLPAPER) wallpaper else parseHexColor(before) ?: Color.Gray }
        FtColorPicker(row.label(), start, { draft = it.toHex() }, {
            picks = false
            val final = draft ?: before
            if (Settings.values[row.settingId]?.text != final) actions.change(row, JsonPrimitive(final))
        }, onReset = { draft = null })
    }
}

/** What a Material accent makes, as the core's `settings.materialSwatches` sends it. */
@Immutable
@Serializable
private class MaterialSwatch(val quarters: List<String>, val primary: String, val onPrimary: String)

@Composable
private fun AccentSwatch(color: Color, name: String, selected: Boolean, icon: String?, material: MaterialSwatch?, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    // The colors are 6 dp inside of the swatch, so they follow with smaller corners.
    val shape = pressedShape(interactions, if (selected) 16.dp * Otx.shapes.roundness else 24.dp, 12.dp)
    val inner = pressedShape(interactions, if (selected) 12.dp * Otx.shapes.roundness else 18.dp, 8.dp)
    Box(
        Modifier.size(48.dp).clip(shape).then(if (selected) Modifier.border(lineWidth(2.dp), Otx.colors.primary, shape) else Modifier)
            .selectable(selected, interactions, if (selected) LocalIndication.current else RoundRipple, role = Role.RadioButton, onClick = onClick).semantics { contentDescription = name }.padding(6.dp),
        Alignment.Center,
    ) {
        val quarters = remember(material) { material?.quarters?.mapNotNull(::parseHexColor) }
        Canvas(Modifier.fillMaxSize().clip(inner)) {
            if (quarters?.size != 4) return@Canvas drawRect(color)
            val half = Size(size.width / 2, size.height / 2)
            drawRect(quarters[0], Offset(half.width, 0f), half)
            drawRect(quarters[1], Offset(half.width, half.height), half)
            drawRect(quarters[2], Offset(0f, half.height), half)
            drawRect(quarters[3], Offset.Zero, half)
        }
        val glyph = icon ?: "check".takeIf { selected }
        if (glyph != null) {
            val badge = material?.primary?.let(::parseHexColor) ?: color
            Box(Modifier.size(24.dp).background(badge, CircleShape), Alignment.Center) {
                FtIcon(glyph, null, Modifier.size(16.dp), material?.onPrimary?.let(::parseHexColor) ?: color.readableText())
            }
        }
    }
}

/** Opens the color picker. */
@Composable
private fun CustomSwatch(color: Color, onClick: () -> Unit) {
    val name = t("Settings.SponsorBlock Settings.Custom Color")
    val panel = Otx.colors
    val interactions = remember { MutableInteractionSource() }
    val inner = pressedShape(interactions, 8.dp * Otx.shapes.roundness, 4.dp)
    Box(
        Modifier.size(48.dp).clip(pressedShape(interactions, 16.dp * Otx.shapes.roundness, 12.dp)).clickable(interactions, LocalIndication.current, role = Role.Button, onClick = onClick).semantics { contentDescription = name }.padding(6.dp)
            .background(color, inner).border(lineWidth(1.dp), panel.token("md-sys-color-on-primary-container", panel.text), inner),
        Alignment.Center,
    ) {
        ControlFillScope {
            val fill = Otx.colors
            Box(Modifier.size(24.dp).background(fill.token("md-sys-color-primary", fill.primary), CircleShape), Alignment.Center) {
                FtIcon("pencil", null, Modifier.size(19.2.dp), fill.token("md-sys-color-on-primary", fill.onPrimary))
            }
        }
    }
}
