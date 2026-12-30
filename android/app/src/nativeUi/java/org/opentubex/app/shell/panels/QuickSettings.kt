package org.opentubex.app.shell.panels

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.math.BigDecimal
import java.util.Locale
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.floatOrNull
import org.opentubex.app.BuildConfig
import org.opentubex.app.core.Core
import org.opentubex.app.core.Settings
import org.opentubex.app.core.Translations
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.BesideField
import org.opentubex.app.design.FieldVariant
import org.opentubex.app.design.FtSelect
import org.opentubex.app.design.FtSlider
import org.opentubex.app.design.FtSwitch
import org.opentubex.app.design.FtTextField
import org.opentubex.app.design.Otx
import org.opentubex.app.design.SelectOption
import org.opentubex.app.design.cardBackground
import org.opentubex.app.design.formatStep
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.inert
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.userText
import org.opentubex.app.settings.ImpactMark
import org.opentubex.app.settings.Mark
import org.opentubex.app.settings.MarkButtons
import org.opentubex.app.settings.MarksSeen
import org.opentubex.app.settings.NewBadge
import org.opentubex.app.settings.SettingsActions
import org.opentubex.app.shell.IdInput
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.NoInput
import org.opentubex.app.shell.QuickSetting
import org.opentubex.app.shell.QuickSettingInput
import org.opentubex.app.shell.QuickSettingSection
import org.opentubex.app.shell.QuickSettingsPage
import org.opentubex.app.shell.SettingsTarget
import org.opentubex.app.shell.SettingsWindow
import org.opentubex.app.shell.ShellProfile
import org.opentubex.app.shell.ShellProfiles
import org.opentubex.app.shell.ShellStatus
import org.opentubex.app.shell.bars.SyncButton
import org.opentubex.app.shell.keys.hasHardwareKeyboard
import org.opentubex.app.shell.overlays.PanelPlace
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.rememberSlice
import org.opentubex.app.shell.tabs.Tab
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.ui.PressSurface
import org.opentubex.app.shell.ui.ProfilePicture
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellIconButton
import org.opentubex.app.shell.ui.ShellRow
import org.opentubex.app.shell.ui.ShellType
import org.opentubex.app.shell.ui.parseHexColor

/**
 * The menu of the profile picture: the active profile, the settings that the
 * user chose for it, and the shortcuts that the header has no room for.
 */
internal fun openQuickSettings(tab: Tab, showsProfiles: Boolean, overflows: Boolean) {
    var profiles by mutableStateOf(showsProfiles)
    ShellOverlays.openPanel(
        PanelPlace.Dropdown, 440.dp,
        // Its first row has the shortcuts of the header there.
        hidesHeaderWhenWide = true,
        title = { if (profiles) t("Profile.Profile Select") else t("Settings.Quick Settings.Quick Settings") },
        onBack = { if (profiles) ({ profiles = false }) else null },
        actions = { close ->
            if (profiles) ShellIconButton("sliders", t("Profile.Profile Settings"), {
                close()
                SettingsWindow.open(SettingsTarget("profile"))
            }, iconSize = 20.dp)
            else Shortcuts(tab, overflows, close)
        },
    ) { close ->
        Box(if (LocalShellLayout.current.isPhone) Modifier.fillMaxSize().cardBackground(RectangleShape) else Modifier) {
            if (profiles) Column { ProfileList(close) } else QuickSettings(tab, overflows, close) { profiles = true }
        }
    }
}

/** The menu as the user arranged it below its button, as in a wide window. It cannot be used here. */
@Composable
internal fun QuickSettingsPreview(modifier: Modifier) {
    val tab = TabStore.active ?: return
    val shape = Otx.shapes.medium
    val menu = Otx.shapes.large
    val layout = LocalShellLayout.current
    BoxWithConstraints(modifier.clip(shape).background(Otx.colors.card).border(lineWidth(1.dp), Otx.colors.divider, shape).inert().padding(8.dp)) {
        ProfilePicture(rememberSlice("shell.status", ShellStatus()).profile, 40.dp, Modifier.align(Alignment.TopEnd), iconSize = 24.dp)
        CompositionLocalProvider(LocalShellLayout provides layout.copy(width = maxOf(layout.width, 601.dp), height = maxOf(layout.height, 601.dp))) {
            Box(
                Modifier.align(Alignment.TopEnd).padding(top = 48.dp).widthIn(max = 440.dp).fillMaxWidth().shadow(8.dp, menu).clip(menu).cardBackground(menu),
            ) { QuickSettings(tab, overflows = false, close = {}) {} }
        }
    }
}

@Composable
private fun Shortcuts(tab: Tab, overflows: Boolean, close: () -> Unit) {
    val status = rememberSlice("shell.status", ShellStatus())
    val isPhone = LocalShellLayout.current.isPhone
    val size = if (isPhone) 48.dp else 36.dp
    val iconSize = if (isPhone) 24.dp else 16.dp
    ShellIconButton("terminal", t("CommandPalette.Open"), {
        close()
        openCommandPalette(tab)
    }, size = size, iconSize = iconSize)
    if (status.manualSync != null && (overflows || !Settings.get("moveSyncToAppHeader", false))) SyncButton(status, size, iconSize)
    val hasDownloads = BuildConfig.BUNDLES_YT_DLP && Settings.get("enableDownloads", true)
    if (hasDownloads && (overflows || !Settings.get("moveDownloadsToAppHeader", false))) {
        ShellIconButton("download", t("Settings.Download Settings.Download Settings"), {
            close()
            SettingsWindow.open(SettingsTarget("downloads"))
        }, size = size, iconSize = iconSize)
    }
    // Elsewhere, the downloads have a button for it.
    if (!hasDownloads && rememberSlice("shell.canOpenFiles", false)) ShellIconButton("folder-open", t("Local Files.Open File"), {
        close()
        Core.launch("shell.openFile", NoInput())
    }, size = size, iconSize = iconSize)
    if (overflows || !Settings.get("moveSettingsToAppHeader", true)) ShellIconButton("gear", t("Settings.Quick Settings.All Settings"), {
        close()
        SettingsWindow.open()
    }, size = size, iconSize = iconSize)
}

@Composable
private fun ProfileList(close: () -> Unit) {
    val state = rememberSlice("shell.profiles", ShellProfiles())
    val colors = Otx.colors
    val search = rememberProfileSearch(state.profiles)
    val shown = if (state.searchable) state.profiles.filter { search.shows(it.id) } else state.profiles
    val open = { profile: ShellProfile ->
        close()
        Core.launch("shell.switchProfile", IdInput(profile.id))
    }
    val list = rememberLazyListState()
    // Each search starts at its first match.
    LaunchedEffect(search.query) { list.scrollToItem(0) }
    if (state.searchable) {
        val layout = LocalShellLayout.current
        // Elsewhere, focusing the field would open an on-screen keyboard over the list.
        val types = LocalConfiguration.current.hasHardwareKeyboard() && !layout.isPhone && !layout.isTv
        val focus = remember { FocusRequester() }
        LaunchedEffect(Unit) { if (types) runCatching { focus.requestFocus() } }
        // Enter can come before the matches of what was typed last.
        var submitted by remember { mutableStateOf("") }
        LaunchedEffect(submitted, search.isCurrent) {
            if (submitted.isNotBlank() && submitted == search.query && search.isCurrent) shown.firstOrNull()?.let(open)
        }
        FtTextField(
            search.query, { search.query = it }, t("Profile.Search Profiles"), Modifier.fillMaxWidth().padding(start = 12.dp, top = 8.dp, end = 12.dp, bottom = 4.dp), FieldVariant.Rounded,
            icon = "magnifying-glass", clearable = true, maxLength = 255, focusRequester = focus,
            onSubmit = if (types) ({ submitted = search.query }) else null,
        )
        if (shown.isEmpty()) Text(
            t("No matches"), Modifier.fillMaxWidth().padding(20.dp).semantics { liveRegion = LiveRegionMode.Polite }, colors.textSecondary, textAlign = TextAlign.Center, style = Otx.type.body,
        )
    }
    LazyColumn(Modifier.fillMaxWidth().ftScrollbar(list), list, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        items(shown, key = { it.id }) { profile ->
            val isActive = profile.id == state.activeId
            PressSurface(
                onClick = { open(profile) },
                modifier = Modifier.fillMaxWidth().defaultMinSize(minHeight = 54.dp).semantics { selected = isActive },
                radius = 12.dp,
                pressedRadius = 4.dp,
                color = if (isActive) colors.selected else Color.Transparent,
                contentColor = if (isActive) colors.onSelected else colors.text,
                contentAlignment = Alignment.CenterStart,
            ) {
                Row(Modifier.padding(horizontal = 12.dp, vertical = 7.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    ProfilePicture(profile, 40.dp, iconSize = 16.dp)
                    Row(Modifier.weight(1f), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                        Text(profile.name, Modifier.weight(1f, fill = false), style = Otx.type.body.userText(), maxLines = 2, overflow = TextOverflow.Ellipsis)
                        val mark = if (isActive) colors.onSelected else colors.textTertiary
                        if (profile.isSeparate) ShellIcon("user-lock", size = 16.dp, tint = mark, label = t("Profile.Separate Profile"))
                        if (profile.hasOwnSettings) ShellIcon("circle-user", size = 16.dp, tint = mark, label = t("Profile.Own Settings"))
                    }
                    if (isActive) ShellIcon("check", size = 20.dp)
                }
            }
        }
    }
}

@Composable
private fun QuickSettings(tab: Tab, overflows: Boolean, close: () -> Unit, showProfiles: () -> Unit) {
    val status = rememberSlice("shell.status", ShellStatus())
    val layout = LocalShellLayout.current
    val isPhoneWidth = layout.width <= 680.dp
    // Narrow headers have no room for the arrows that turn while the app syncs.
    val showsSync = status.syncing && layout.hasBottomBar && layout.width < 480.dp && !Settings.get("hideHeaderSyncIndicator", false) &&
        (overflows || status.manualSync == null || !Settings.get("moveSyncToAppHeader", false))
    val sections = rememberSlice("shell.quickSettings", QuickSettingsPage(tab.route.path, isPhoneWidth), emptyList<QuickSettingSection>())
    LaunchedEffect(Unit) { Core.launch("shell.loadRegions", NoInput()) }
    val list = rememberLazyListState()
    LazyColumn(Modifier.fillMaxWidth().ftScrollbar(list), list) {
        item(key = "profile") {
            Row(Modifier.padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                ProfileSummary(status, layout.isTv, Modifier.weight(1f), showProfiles)
                if (!layout.isPhone) Row(Modifier.padding(end = 8.dp), Arrangement.spacedBy(8.dp)) { Shortcuts(tab, overflows, close) }
            }
        }
        for (section in sections) item(key = section.id, contentType = "section") { SettingSection(section, isPaired = !layout.isPhone && layout.width > 400.dp) }
        item(key = "links") {
            Divider()
            Column(Modifier.padding(horizontal = 8.dp, vertical = 4.dp)) {
                if (showsSync) {
                    ShellRow("${t("Settings.Sync Settings.Sync Settings")}: ${status.syncLabel}", {
                        close()
                        SettingsWindow.open(SettingsTarget(section = "sync"))
                    }, Modifier.fillMaxWidth(), icon = "arrows-rotate", iconSize = 19.2.dp, iconTint = Otx.colors.text, minHeight = 40.dp, gap = 10.dp, padding = 12.dp)
                }
                ShellRow(t("About.About"), {
                    close()
                    SettingsWindow.open(SettingsTarget("about"))
                }, Modifier.fillMaxWidth(), icon = "circle-info", iconSize = 19.2.dp, iconTint = Otx.colors.text, minHeight = 40.dp, gap = 10.dp, padding = 12.dp) {
                    ShellIcon("angle-right", size = 16.dp, tint = Otx.colors.textSecondary)
                }
            }
        }
    }
}

/** The active profile, which leads to the others. */
@Composable
private fun ProfileSummary(status: ShellStatus, isRemote: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val hint = when {
        Settings.get("openProfileListFirst", false) -> null
        isRemote -> t("Settings.Quick Settings.Profile Selector Remote Hint")
        else -> t("Settings.Quick Settings.Profile Selector Touch Hint")
    }
    PressSurface(onClick, modifier, radius = 12.dp, pressedRadius = 4.dp, contentAlignment = Alignment.CenterStart) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 6.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            ProfilePicture(status.profile, 40.dp, iconSize = 16.dp)
            Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                Text(status.profile.name, style = Otx.type.label.copy(fontSize = 13.33.sp, lineHeight = 17.3.sp, fontWeight = FontWeight.Bold).userText(), maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (hint != null) Text(hint, color = Otx.colors.textSecondary, style = Otx.type.caption.copy(lineHeight = 15.6.sp))
            }
            Box(Modifier.width(12.dp), Alignment.Center) { ShellIcon("angle-right", Modifier.requiredSize(16.dp), size = 16.dp) }
        }
    }
}

@Composable
private fun Divider() = Box(Modifier.fillMaxWidth().height(lineWidth(1.dp)).background(Otx.colors.divider))

@Composable
private fun SettingSection(section: QuickSettingSection, isPaired: Boolean) {
    Divider()
    // Controls bring room around them for the finger, and labels in an outline are higher than the outline, which counts as a part of the gaps.
    fun room(setting: QuickSetting) = if (setting.control == "toggle") 8.dp else if (setting.control == "slider") 2.dp else 0.dp
    Column(Modifier.padding(start = 12.dp, top = 9.dp, end = 12.dp, bottom = 16.dp - (section.settings.lastOrNull()?.let(::room) ?: 0.dp))) {
        Row(Modifier.semantics { heading() }, Arrangement.spacedBy(5.6.dp), Alignment.CenterVertically) {
            if (section.icon != null) ShellIcon(section.icon, size = 14.4.dp, tint = Otx.colors.textSecondary)
            Text(section.label.uppercase(Locale.forLanguageTag(Translations.catalog.locale)), color = Otx.colors.textSecondary, style = ShellType.style(12, 14, FontWeight.SemiBold))
        }
        var gapAbove = 7.dp
        for (row in if (isPaired) section.settings.pairedRows() else section.settings.map(::listOf)) {
            val own = when (row.first().control) {
                "toggle" -> room(row.first())
                "slider" -> 0.dp
                else -> 1.dp
            }
            Row(Modifier.padding(top = (gapAbove - own).coerceAtLeast(0.dp)), Arrangement.spacedBy(8.dp)) { for (setting in row) MarksSeen(setting.id, setting.marks?.isNew == true, Modifier.weight(1f)) { QuickSettingControl(setting) } }
            gapAbove = 16.dp - room(row.first())
        }
    }
}

/** Neighboring choices share a row, two at a time. */
private fun List<QuickSetting>.pairedRows(): List<List<QuickSetting>> {
    val rows = ArrayList<List<QuickSetting>>()
    var index = 0
    while (index < size) {
        val next = getOrNull(index + 1)
        if (this[index].isPaired && next?.isPaired == true) {
            rows += listOf(this[index], next)
            index += 2
        } else rows += listOf(this[index++])
    }
    return rows
}

/** @param marksWidth what the marks beside a field take, also while there are none. As much as they need where not given. */
@Composable
internal fun QuickSettingControl(setting: QuickSetting, modifier: Modifier = Modifier.fillMaxWidth(), marksWidth: Dp? = null) {
    // Shown at once, until the core confirms the change or keeps the old value.
    var chosen by remember(setting.value) { mutableStateOf<JsonElement?>(null) }
    val value = chosen ?: setting.value
    fun choose(next: JsonElement) {
        chosen = next
        Core.launch("shell.setQuickSetting", QuickSettingInput(setting.id, next)) { chosen = null }
    }
    fun number(value: Float) = JsonPrimitive(BigDecimal(formatStep(value, setting.step)))
    when (setting.control) {
        "toggle" -> {
            val on = setting.onValue ?: JsonPrimitive(true)
            FtSwitch(
                setting.label,
                value == on || (value as? JsonPrimitive)?.booleanOrNull == true,
                { choose(if (it) on else setting.offValue ?: JsonPrimitive(false)) },
                // The room around the switch that takes touches is no visible margin.
                modifier.offset(x = (-6).dp),
                enabled = !setting.disabled,
                after = { QuickMarks(setting) },
            )
        }
        "slider" -> FtSlider(
            setting.label,
            (value as? JsonPrimitive)?.floatOrNull ?: setting.min,
            { choose(number(it)) },
            setting.min..setting.max,
            setting.step,
            modifier,
            onPreview = { if (setting.id !in MOVES_CONTROLS) Settings.values[setting.id] = number(it) },
            format = { "${formatStep(it, setting.step)}${setting.unit}" },
            enabled = !setting.disabled,
            labelGap = 2.dp,
            after = { QuickMarks(setting) },
        )
        else -> Row(modifier) {
            FtSelect(
                setting.label,
                remember(setting.options) { setting.options.map { SelectOption(it.value, it.name, it.icon, color = it.color?.let(::parseHexColor), group = it.group) } },
                value,
                ::choose,
                Modifier.weight(1f),
                setting.icon,
                enabled = !setting.disabled && setting.options.isNotEmpty(),
            )
            BesideField(if (marksWidth == null) Modifier else Modifier.width(marksWidth).wrapContentWidth(Alignment.Start, unbounded = true)) { QuickMarks(setting, Modifier.padding(start = 8.dp), holdsReset = true) }
        }
    }
}

/**
 * Resets the setting, and has it sync or not, like the marks in the settings.
 * @param holdsReset keeps the reset button's place beside the sync button, so that the fields have one width
 */
@Composable
private fun QuickMarks(setting: QuickSetting, modifier: Modifier = Modifier, holdsReset: Boolean = false) {
    val marks = setting.marks ?: return
    val highlights by rememberSetting("highlightChangedSettings", true)
    val actions = remember { SettingsActions { ShellOverlays.toast(it, "circle-exclamation") } }
    val id = listOf(setting.id)
    val isReset = marks.changed && highlights
    val buttons = buildList {
        marks.synced?.let { synced -> add(Mark.sync(synced) { actions.setSynced(id, !synced) }) }
        marks.profile?.let { profile -> add(Mark.profile(profile) { actions.useShared(id) }) }
        if (isReset) add(Mark.reset { actions.reset(id) })
    }
    if (buttons.isEmpty() && marks.performanceImpact == null && !marks.isNew) return
    Row(modifier, Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
        marks.performanceImpact?.let { ImpactMark(it) }
        if (marks.isNew) NewBadge()
        MarkButtons(buttons)
        if (holdsReset && marks.synced != null && !isReset) Spacer(Modifier.width(16.dp))
    }
}

/** Other sliders show their effect while they are dragged. These would move the slider away from the finger. */
private val MOVES_CONTROLS = setOf("uiScale", "fontSize")
