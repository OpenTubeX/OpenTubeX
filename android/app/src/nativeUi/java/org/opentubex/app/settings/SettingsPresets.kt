package org.opentubex.app.settings

import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.offset
import kotlinx.serialization.Serializable
import org.opentubex.app.core.t
import org.opentubex.app.design.*

private const val CUSTOM_PRESET = "custom"

/** One choice for several settings. It is `custom` while they match none of its presets. */
@Composable
internal fun PresetRow(row: SettingsRow) {
    val actions = LocalSettingsScope.current.actions
    val known = SettingsPages.presets[row.id]
    val preset = known ?: CUSTOM_PRESET
    val options = row.options.filter { it.value.text != CUSTOM_PRESET || preset == CUSTOM_PRESET }.map { SelectOption(it.value.text, it.name(), it.icon) }
    // Settings that differ from their defaults can still belong to the default choice.
    val marks = RowMarks(row.settings, known != null && known != row.defaultPreset, if (row.syncsElsewhere) emptyList() else row.settings) { actions.applyPreset(row.id, row.defaultPreset) }
    RowFrame(
        row, marks = marks,
        control = { FtSelect(row.label(), options, preset, { chosen -> if (chosen != CUSTOM_PRESET) actions.applyPreset(row.id, chosen) }, it, showsLabel = false) },
        details = if (known != null && row.id == "dataSaver") ({ DataSaverSettings(preset) }) else null,
    )
}

/** A setting that Data saver changes, see `settings.dataSaver` in src/nativeCore/api/settingsPresets.js. */
@Immutable
@Serializable
private class DataSaverSetting(val place: SettingPlace, val label: String, val value: String, val savesData: Boolean)

/** The settings that Data saver changes, each with a link to its row. */
@Composable
private fun DataSaverSettings(preset: String) {
    val settings = rememberSlice<List<DataSaverSetting>>("settings.dataSaver").value ?: return
    val place = LocalSettingsScope.current.place
    // It explains Custom without a tap, but only as the page opens: opening
    // later would move the row that the user is changing.
    var isOpen by rememberSaveable { mutableStateOf(preset == CUSTOM_PRESET) }
    // The toggle's text starts where the row's does.
    val outdented = Modifier.layout { measurable, constraints ->
        val outset = 8.dp.roundToPx()
        val content = measurable.measure(constraints.offset(horizontal = outset))
        layout(content.width - outset, content.height) { content.placeRelative(-outset, 0) }
    }
    BoxWithConstraints(outdented.fillMaxWidth()) {
        val isNarrow = maxWidth <= 480.dp
        Column {
            val onlySome = preset == CUSTOM_PRESET && settings.any { !it.savesData }
            DisclosureToggle(t("Settings.Player Settings.Data Saver.${if (onlySome) "Only Some Save Data" else "Settings It Changes"}"), isOpen) { isOpen = !isOpen }
            if (isOpen) Column(Modifier.padding(top = 8.dp)) { for (setting in settings) DataSaverLink(setting, isNarrow) { place.open(setting.place) } }
        }
    }
}

@Composable
private fun DataSaverLink(setting: DataSaverSetting, isNarrow: Boolean, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val style = Otx.type.supporting
    val surface = PressStyle(Color.Transparent, colors.text.copy(alpha = 0.08f), colors.text.copy(alpha = 0.12f), radius = 8.dp * Otx.shapes.roundness, focus = colors.primary, focusContrast = colors.focusContrast)
    Row(
        Modifier.fillMaxWidth().pressSurface(interactions, surface).clickable(interactions, null, role = Role.Button, onClick = onClick)
            .heightIn(min = Otx.window.touchTarget).padding(horizontal = 8.dp, vertical = 6.dp),
        Arrangement.spacedBy(16.dp),
        Alignment.CenterVertically,
    ) {
        val label: @Composable (Modifier) -> Unit = { Text(setting.label, it, colors.text, style = style) }
        val value: @Composable (Modifier) -> Unit = { Text(setting.value, it, colors.textSecondary, style = style) }
        if (isNarrow) Column(Modifier.weight(1f)) {
            label(Modifier)
            value(Modifier)
        } else {
            label(Modifier.weight(1f))
            value(Modifier.weight(0.6f))
        }
        val badge = if (isNarrow) Modifier else Modifier.weight(0.6f)
        if (setting.savesData) Row(badge, Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
            FtIcon("check", null, Modifier.size(16.8.dp), colors.primary)
            Text(t("Settings.Player Settings.Data Saver.Saves Data"), color = colors.primary, style = style.copy(fontWeight = FontWeight.SemiBold))
        } else if (!isNarrow) Spacer(badge)
        FtIcon("angle-right", null, Modifier.size(21.6.dp), colors.textSecondary)
    }
}
