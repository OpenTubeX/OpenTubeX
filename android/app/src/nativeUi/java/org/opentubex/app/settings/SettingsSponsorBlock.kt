package org.opentubex.app.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t
import org.opentubex.app.design.*
import org.opentubex.app.design.RoundRipple
import org.opentubex.app.design.SelectionContainer
import org.opentubex.app.design.lineWidth

@Immutable
@Serializable
private class ColorPalette(val name: String, val label: String, val colors: List<PaletteColor>)

@Immutable
@Serializable
private class PaletteColor(val name: String, val label: String, val color: String, val onColor: String)

/** The page's items share the palette whose colors they offer, until the page closes. */
private var shownPalette by mutableStateOf<String?>(null)
private var paletteReaders = 0

@Composable
private fun rememberPalettes() = rememberCall<NoInput, List<ColorPalette>>("settings.colorPalettes", NoInput)

/** The palette that most of the categories' colors come from, so that they are among the offered ones. */
private fun commonPalette(palettes: List<ColorPalette>): String {
    val used = SettingsTree.loaded?.categories.orEmpty().flatMap { it.tabs }.flatMap { it.sections }.flatMap { it.rows }.flatMap { it.subpages }.flatMap { it.sections }
        .flatMap { it.rows }.filter { it.control == "sponsorblock-category" }.mapNotNull { (Settings.values[it.settingId] as? JsonObject)?.get("color")?.text }
    return palettes.maxByOrNull { palette -> used.count { color -> palette.colors.any { it.name == color } } }?.name.orEmpty()
}

/** Chosen once, as the offered colors would change below the user's finger with the settings. */
@Composable
private fun rememberShownPalette(palettes: List<ColorPalette>): String {
    val common = remember(palettes) { commonPalette(palettes) }
    LaunchedEffect(common) { if (shownPalette == null && palettes.isNotEmpty()) shownPalette = common }
    // The colors can be others by the time the page opens again.
    DisposableEffect(Unit) {
        paletteReaders++
        onDispose { if (--paletteReaders == 0) shownPalette = null }
    }
    return shownPalette ?: common
}

@Composable
internal fun ColorPaletteRow(row: SettingsRow) {
    val palettes = rememberPalettes().value ?: return
    val selected = rememberShownPalette(palettes)
    RowFrame(row, marks = null, control = {
        FtSelect(row.label(), palettes.map { SelectOption(it.name, it.label) }, selected, { shownPalette = it }, it, showsLabel = false)
    })
}

/** What happens with the segments of a category, and the color that marks them. */
@Composable
internal fun SegmentCategoryRow(row: SettingsRow) {
    val actions = LocalSettingsScope.current.actions
    val palettes = rememberPalettes().value.orEmpty()
    val value = rememberValue(row.settingId).value as? JsonObject ?: return
    val defaults = SettingsPages.defaults[row.settingId] as? JsonObject
    val shownName = rememberShownPalette(palettes)
    val palette = palettes.find { it.name == shownName }
    val color = value["color"]?.text.orEmpty()
    // Highlights are single moments, which can't be skipped by themselves.
    val offered = row.options.mapTo(HashSet()) { it.value.text }
    val skip = value["skip"]?.text.orEmpty().takeIf { it in offered } ?: "promptToSkip"
    var draft by remember { mutableStateOf<Color?>(null) }
    var picks by remember { mutableStateOf(false) }
    val isCustom = color.startsWith("#")
    val shown = draft ?: if (isCustom) parseHexColor(color) else palettes.firstNotNullOfOrNull { group -> group.colors.find { it.name == color } }?.color?.let(::parseHexColor)
    fun change(property: String, next: JsonElement) = actions.change(row, JsonObject(value + (property to next)))

    RowFrame(
        row, icon = "circle", marks = RowMarks(row.settings, defaults != null && defaults["skip"] != value["skip"]) { defaults?.get("skip")?.let { change("skip", it) } },
        tile = { Box(Modifier.size(40.dp).background(shown ?: Otx.colors.primary, Otx.shapes.medium).border(lineWidth(1.dp), Otx.colors.text.copy(alpha = 0.2f), Otx.shapes.medium)) },
        control = { FtSelect(t(row.skipLabelKey!!), row.options.map { SelectOption(it.value.text, it.name(), it.icon) }, skip, { change("skip", JsonPrimitive(it)) }, it, showsLabel = false) },
        below = {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                FlowRow(Modifier.weight(1f, fill = false).selectableGroup(), Arrangement.spacedBy(6.dp), Arrangement.spacedBy(6.dp)) {
                    for (choice in palette?.colors.orEmpty()) ColorDot(parseHexColor(choice.color) ?: continue, parseHexColor(choice.onColor) ?: continue, choice.label, choice.name == color && draft == null, null) { change("color", JsonPrimitive(choice.name)) }
                    val custom = shown.takeIf { isCustom || draft != null }
                    ColorDot(custom, custom?.readableText() ?: Otx.colors.textSecondary, t("Settings.SponsorBlock Settings.Custom Color"), isCustom, "pencil") { picks = true }
                }
                // No sync mark here, as one setting holds both.
                if (defaults != null && defaults["color"] != value["color"]) {
                    MarkedLabel("", Otx.type.body, marks = RowMarks(listOf(row.id + ":color"), true) { defaults["color"]?.let { change("color", it) } })
                } else {
                    // The colors do not wrap anew when the mark shows.
                    Spacer(Modifier.width(24.dp))
                }
            }
        },
    )
    if (picks) {
        val before = remember { shown ?: Color.Gray }
        FtColorPicker("${row.label()}: ${t("Settings.SponsorBlock Settings.Category Color")}", before, { draft = it }, {
            picks = false
            // Closing without the choice has brought the old color back.
            draft?.takeIf { it.toHex() != before.toHex() }?.let { change("color", JsonPrimitive(it.toHex())) }
            draft = null
        })
    }
}

/** @param color null for the custom color while a preset is chosen */
@Composable
private fun ColorDot(color: Color?, onColor: Color, name: String, selected: Boolean, icon: String?, onClick: () -> Unit) {
    val text = Otx.colors.text
    val shape = if (selected) Otx.shapes.small else CircleShape
    val corner = 8.dp * Otx.shapes.roundness
    Box(
        Modifier.size(28.dp).selectable(selected, null, RoundRipple, role = Role.RadioButton, onClick = onClick).semantics { contentDescription = name }
            .drawBehind {
                val line = 2.dp.toPx()
                // Around the color, with a gap
                val outset = 2.dp.toPx() + line / 2
                if (selected) drawRoundRect(text, Offset(-outset, -outset), Size(size.width + outset * 2, size.height + outset * 2), CornerRadius(corner.toPx() + outset), Stroke(line))
                if (color == null) drawCircle(onColor, (size.minDimension - 1.dp.toPx()) / 2, style = Stroke(1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 3.dp.toPx()))))
            }
            .then(if (color == null) Modifier else Modifier.background(color, shape).border(lineWidth(1.dp), text.copy(alpha = 0.2f), shape)),
        Alignment.Center,
    ) {
        val shown = icon ?: "check".takeIf { selected }
        if (shown != null) FtIcon(shown, null, Modifier.size(if (icon == null) 19.2.dp else 16.8.dp), onColor)
    }
}

/** The ID that submissions use without one of the user's own. It only shows after a tap. */
@Composable
internal fun GeneratedUserIdRow(row: SettingsRow) {
    val id = rememberValue(row.settingId).value.text
    if (id.isEmpty()) return
    val overlays = LocalSettingsScope.current.overlays
    val context = LocalContext.current
    var revealed by rememberSaveable { mutableStateOf(false) }
    val keys = "Settings.SponsorBlock Settings"
    Box(Modifier.fillMaxWidth().padding(vertical = 8.dp), Alignment.Center) {
        if (!revealed) return@Box FtButton(row.label(), { revealed = true }, icon = row.icon)
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            androidx.compose.foundation.layout.Column(Modifier.weight(1f)) {
                MarkedLabel(t("$keys.Generated SponsorBlock User ID"), Otx.type.label, t("$keys.Generated SponsorBlock User ID Tooltip"))
                SelectionContainer { Text(id, style = Otx.type.supporting.copy(fontFamily = FontFamily.Monospace)) }
            }
            FtIconButton("copy", t("$keys.Generated SponsorBlock User ID Copy Button"), {
                context.copyText(row.label(), id, secret = true)
                overlays.toast(t("$keys.Generated SponsorBlock User ID Copied"), "copy")
            }, size = 48.dp)
        }
    }
}

/** What the list of channels with generated videos has. */
@Composable
internal fun AiSlopFooter() {
    val status = rememberSlice<String>("settings.aiSlopList").value ?: return
    Text(status, Modifier.fillMaxWidth().padding(vertical = 12.dp), Otx.colors.textSecondary, textAlign = androidx.compose.ui.text.style.TextAlign.Center, style = Otx.type.supporting)
}
