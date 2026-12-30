package org.opentubex.app.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.movableContentOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.*

private val ICON_TILE = 40.dp
private val COLUMN_GAP = 16.dp
private val MARK_WIDTH = 15.dp
private val IMPACT_SIZE = 16.4.dp

/** The marks beside a name: whether the settings differ from their defaults, and whether they sync or belong to a profile. */
internal class RowMarks(
    val settings: List<String>,
    val isChanged: Boolean,
    val synced: List<String> = settings,
    val syncLabel: (isSynced: Boolean) -> String = ::settingSyncLabel,
    val onReset: () -> Unit,
)

@Composable
internal fun rememberMarks(row: SettingsRow): RowMarks {
    val actions = LocalSettingsScope.current.actions
    val settings = if (row.unmarked) emptyList() else row.settings
    return RowMarks(settings, settings.any(SettingsPages::isChanged)) { actions.reset(settings, row.id) }
}

private fun settingSyncLabel(isSynced: Boolean) = t("Settings.Sync Settings.${if (isSynced) "Disable" else "Enable"} Setting Sync")

/** The marks of a list that is a page of its own, there and beside the button that opens it. */
@Composable
internal fun ListMarks(row: SettingsRow, modifier: Modifier = Modifier) {
    val enable = row.enableSyncLabelKey
    val disable = row.disableSyncLabelKey
    MarkIcons(
        if (enable == null || disable == null) RowMarks(row.settings, isChanged = false) {}
        else RowMarks(row.settings, isChanged = false, syncLabel = { t(if (it) disable else enable) }) {},
        modifier,
    )
}

/**
 * The icon, name, description and control of a setting. The control goes beside
 * the text where there is room, and below it otherwise. The marks are at the
 * control, and after the name without one.
 *
 * @param end stays at the end of the row, such as a chevron
 * @param switch like [end], with the marks before it
 * @param below follows the text at its start
 * @param details like [below], and brings its own room
 */
@Composable
internal fun RowFrame(
    row: SettingsRow,
    modifier: Modifier = Modifier,
    label: String = row.label(),
    description: String? = row.description(),
    help: String? = row.tooltip(),
    icon: String? = row.icon,
    marks: RowMarks? = rememberMarks(row),
    tile: @Composable () -> Unit = { IconTile(icon) },
    iconPlace: Alignment.Vertical = Alignment.CenterVertically,
    end: (@Composable () -> Unit)? = null,
    switch: (@Composable () -> Unit)? = null,
    control: (@Composable (Modifier) -> Unit)? = null,
    below: (@Composable ColumnScope.() -> Unit)? = null,
    details: (@Composable () -> Unit)? = null,
) {
    val compact = LocalCompactRows.current
    val indent = if (icon == null) 0.dp else ICON_TILE + COLUMN_GAP
    val isChanged = marks?.isChanged == true
    // The same control in both places, so that a dialog it has open outlives a rotation.
    val current by rememberUpdatedState(control)
    val placed = remember { movableContentOf<Modifier> { current?.invoke(it) } }
    Column(modifier.fillMaxWidth().padding(vertical = 12.dp * Otx.density)) {
        Row(if (switch == null) Modifier else Modifier.heightIn(min = 48.dp), Arrangement.spacedBy(COLUMN_GAP), Alignment.CenterVertically) {
            if (icon != null) Box(Modifier.align(iconPlace)) { tile() }
            Column(Modifier.weight(1f)) {
                // A slider that has no icon stands by itself, not in a list of rows.
                val style = if (icon == null && row.control == "slider") Otx.type.body else Otx.type.rowTitle
                MarkedLabel(label, style.hyphenated(), help, marks.takeIf { control == null && switch == null }, row.performanceImpact, row.isNew)
                if (description != null) Text(description, Modifier.padding(top = 2.dp), Otx.colors.textSecondary, style = Otx.type.supporting.hyphenated())
            }
            if (switch != null) {
                LeadingMarks(marks)
                switch()
            }
            if (control != null && !compact) {
                LeadingMarks(marks)
                placed(Modifier.widthIn(max = 420.dp).weight(0.8f))
            }
            end?.invoke()
        }
        if (control != null && compact) {
            Row(Modifier.padding(start = indent, top = 8.dp).fillMaxWidth().changedMark(isChanged, inset = 0.dp), verticalAlignment = Alignment.CenterVertically) {
                placed(Modifier.weight(1f))
                // The room keeps a slider's track from changing its length under the finger.
                val keepsRoom = row.control == "slider"
                if (marks != null) MarkIcons(marks, if (keepsRoom) Modifier.padding(start = 5.dp) else Modifier.padding(start = 8.dp, end = 7.dp), keepsRoom)
            }
        }
        if (below != null) Column(Modifier.padding(start = indent, top = 10.dp).fillMaxWidth(), content = below)
        if (details != null) Box(Modifier.padding(start = indent)) { details() }
        for (detail in row.details) DetailContent(detail, Modifier.padding(start = indent))
    }
}

@Composable
internal fun IconTile(icon: String?, container: Color? = null, content: Color = Otx.colors.text) {
    val colors = Otx.colors
    val tint = colors.token("primary-tint", colors.primary)
    Box(Modifier.size(ICON_TILE).background(container ?: tint.copy(alpha = 0.18f), Otx.shapes.medium), Alignment.Center) {
        if (!icon.isNullOrEmpty()) FtIcon(icon, null, Modifier.size(21.6.dp), content)
    }
}

/** The marks of a row before its control. Their room stays, so that the text does not wrap anew when a setting changes. */
@Composable
private fun LeadingMarks(marks: RowMarks?) {
    val highlights by rememberSetting("highlightChangedSettings", true)
    if (marks == null || marks.settings.isEmpty() || !highlights && shownMarks(marks, highlights = false).isEmpty()) return
    // The row's own gap is wider than the one between marks and control, so they reach into it.
    val closer = Modifier.layout { measurable, constraints ->
        val marks = measurable.measure(constraints)
        layout((marks.width - (COLUMN_GAP - 6.5.dp).roundToPx()).coerceAtLeast(0), marks.height) { marks.placeRelative(0, 0) }
    }
    Box(closer.heightIn(min = 48.dp).changedMark(marks.isChanged, inset = 0.dp, gap = 0.dp).padding(start = if (highlights) 12.dp else 0.dp), Alignment.Center) {
        MarkIcons(marks, keepsRoom = true, leads = true)
    }
}

/** A line at the start of settings that were changed, [gap] away from them. */
@Composable
internal fun Modifier.changedMark(isChanged: Boolean, inset: Dp = 8.dp, gap: Dp = 12.dp): Modifier {
    val highlights by rememberSetting("highlightChangedSettings", true)
    if (!isChanged || !highlights) return this
    val colors = Otx.colors
    val color = colors.token("settings-changed-color", colors.primary)
    val atEnd = LocalLayoutDirection.current == LayoutDirection.Rtl
    return drawBehind {
        val width = 3.dp.toPx()
        val offset = gap.toPx()
        drawRect(color, Offset(if (atEnd) size.width + offset - width else -offset, inset.toPx()), Size(width, size.height - inset.toPx() * 2))
    }
}

/** A name with its help, its marks and what it costs, which follow its last word. Without a name, only those show. */
@Composable
internal fun MarkedLabel(
    label: String,
    style: TextStyle,
    help: String? = null,
    marks: RowMarks? = null,
    impact: SettingsTree.PerformanceImpact? = null,
    isNew: Boolean = false,
    modifier: Modifier = Modifier,
    color: Color = Otx.colors.text,
) {
    val marksImpact by rememberSetting("showPerformanceImpactIndicators", false)
    val marksNew by rememberSetting("showNewSettingIndicators", true)
    val showsImpact = impact != null && marksImpact
    val showsNew = isNew && marksNew
    val highlights by rememberSetting("highlightChangedSettings", true)
    if (label.isEmpty()) {
        return Row(modifier, Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
            if (help != null) FtHelp(help)
            if (showsImpact) ImpactMark(impact!!)
            if (showsNew) NewBadge()
            if (marks != null) MarkIcons(marks)
        }
    }
    val after = ArrayList<Pair<Dp, @Composable () -> Unit>>()
    if (showsImpact) after += IMPACT_SIZE to { ImpactMark(impact!!) }
    if (showsNew) after += NEW_DOT to { NewBadge() }
    if (help != null) after += 24.dp to { FtHelp(help) }
    if (marks != null) shownMarks(marks, highlights).forEach { mark -> after += 24.dp to { MarkButton(mark) } }
    if (after.isEmpty()) return Text(label, modifier, color, style = style)

    val density = LocalDensity.current
    val content = after.withIndex().associate { (index, item) ->
        val placeholder = with(density) { Placeholder((item.first + 4.dp).toSp(), 24.dp.toSp(), PlaceholderVerticalAlign.TextCenter) }
        index.toString() to InlineTextContent(placeholder) { Box(Modifier.fillMaxHeight().padding(start = 4.dp), Alignment.Center) { item.second() } }
    }
    val text = remember(label, after.size) {
        buildAnnotatedString {
            append(label)
            // Keeps the first mark on the line of the last word.
            append('\u00A0')
            after.indices.forEach { appendInlineContent(it.toString(), " ") }
        }
    }
    Text(text, modifier, color, style = style, inlineContent = content)
}

/** A small button that tells something about a setting and changes it. */
internal class Mark private constructor(val icon: String, val label: String, val isReset: Boolean, val onClick: () -> Unit) {
    companion object {
        fun reset(onClick: () -> Unit) = Mark("arrow-rotate-left", t("Settings.Reset Setting to Default"), true, onClick)
        fun sync(isSynced: Boolean, label: String = settingSyncLabel(isSynced), onClick: () -> Unit) = Mark(if (isSynced) "link" else "link-slash", label, false, onClick)
        fun profile(name: String, onClick: () -> Unit) = Mark("circle-user", t("Settings.Profile Setting", "profile" to name), false, onClick)
    }
}

@Composable
private fun MarkButton(mark: Mark, modifier: Modifier = Modifier) = FtInlineButton(
    mark.icon, mark.label, mark.onClick, modifier.semantics { this[SettingMark] = Unit }, iconSize = iconSizeFor(12.sp),
    tint = if (mark.isReset) Otx.colors.token("settings-changed-color", Otx.colors.primary) else Otx.colors.textSecondary,
)

@Composable
private fun shownMarks(marks: RowMarks, highlights: Boolean): List<Mark> {
    val own = syncMarks(marks)
    return if (marks.isChanged && highlights) own + Mark.reset(marks.onReset) else own
}

/** The marks of settings beside their control, or before it with [leads]. With [keepsRoom], the one that resets them has its room before it shows. */
@Composable
internal fun MarkIcons(marks: RowMarks, modifier: Modifier = Modifier, keepsRoom: Boolean = false, leads: Boolean = false) {
    val highlights by rememberSetting("highlightChangedSettings", true)
    MarkButtons(shownMarks(marks, highlights), modifier, hasRoom = keepsRoom && highlights && !marks.isChanged, leads)
}

/**
 * @param hasRoom keeps the room of another mark after those that show
 * @param leads has them in reverse, so that the ones that always show stay beside the control after them
 */
@Composable
internal fun MarkButtons(shown: List<Mark>, modifier: Modifier = Modifier, hasRoom: Boolean = false, leads: Boolean = false) {
    if (shown.isEmpty() && !hasRoom) return
    Row(modifier, Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
        if (hasRoom && leads) Spacer(Modifier.width(MARK_WIDTH))
        // Their touch areas reach beyond the glyphs.
        for (mark in if (leads) shown.asReversed() else shown) MarkButton(mark, Modifier.width(MARK_WIDTH).wrapContentWidth(unbounded = true))
        if (hasRoom && !leads) Spacer(Modifier.width(MARK_WIDTH))
    }
}

@Composable
private fun syncMarks(marks: RowMarks): List<Mark> {
    val settings = marks.synced
    val state = SettingsPages.marks
    val actions = LocalSettingsScope.current.actions
    val syncable = settings.filter(state.synced::containsKey)
    return buildList {
        if (syncable.isNotEmpty()) {
            val synced = syncable.any { state.synced[it] == true }
            add(Mark.sync(synced, marks.syncLabel(synced)) { actions.setSynced(syncable, !synced) })
        }
        if (settings.any(state.ofProfile::contains)) add(Mark.profile(state.profile) { actions.useShared(settings) })
    }
}

/** That a setting costs resources, as an icon beside its name that says more to screen readers. */
@Composable
internal fun ImpactMark(impact: SettingsTree.PerformanceImpact) {
    val isHigh = impact.level == "high"
    val level = t("Settings.Performance Impact.${if (isHigh) "High" else "Moderate"}")
    val resources = impact.resources.joinToString { t("Settings.Performance Impact.Resources.$it") }
    FtIcon(
        if (isHigh) "gauge-high" else "gauge", "$level: ${t("Settings.Performance Impact.Description", "resources" to resources)}",
        Modifier.size(IMPACT_SIZE), if (isHigh) Otx.colors.errorText else Color(0xFFD98E00),
    )
}

private val NEW_DOT = 6.dp

/** That a newer version added a setting, which the user has not seen yet. */
@Composable
internal fun NewBadge() {
    val interactions = remember { MutableInteractionSource() }
    val meaning = t("Settings.New Settings.Description")
    Box(Modifier.hoverable(interactions)) {
        Spacer(Modifier.size(NEW_DOT).background(Otx.colors.primary, CircleShape).semantics { contentDescription = meaning })
        HoverTooltip(meaning, interactions)
    }
}

private val ACTIVATING_KEYS = setOf(Key.Enter, Key.NumPadEnter, Key.DirectionCenter, Key.Spacebar)

/**
 * Marks a new setting as seen once something in it is tapped, or opens, such as
 * a select. Changing the setting marks it in the core.
 */
@Composable
internal fun MarksSeen(setting: String?, isNew: Boolean, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val mark = remember(setting, isNew) { if (setting == null || !isNew) null else ({ SettingsPages.markSeen(listOf(setting)); Unit }) }
    val input = if (mark == null) Modifier else Modifier.pointerInput(mark) {
        awaitEachGesture {
            // Before the control consumes them
            awaitFirstDown(requireUnconsumed = false, PointerEventPass.Initial)
            if (waitForUpOrCancellation(PointerEventPass.Initial) != null) mark()
        }
    }.onPreviewKeyEvent {
        if (it.type == KeyEventType.KeyUp && it.key in ACTIVATING_KEYS) mark()
        false
    }
    CompositionLocalProvider(LocalOnOpen provides (mark ?: {})) { Box(modifier.then(input)) { content() } }
}

/** The whole row switches. */
@Composable
internal fun SwitchRow(row: SettingsRow, checked: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    RowFrame(
        row,
        Modifier.focusRing(interactions, 8.dp * Otx.shapes.roundness)
            .toggleable(checked, interactions, ripple(color = Otx.colors.text), enabled, Role.Switch, onChange),
        switch = { FtSwitchTrack(checked, interactions, enabled = enabled) },
    )
}

/** The whole row opens something. */
@Composable
internal fun LinkRow(row: SettingsRow, enabled: Boolean = true, control: (@Composable (Modifier) -> Unit)? = null, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val onOpen = LocalOnOpen.current
    RowFrame(
        row,
        Modifier.focusRing(interactions, 8.dp * Otx.shapes.roundness).clickable(interactions, ripple(color = Otx.colors.text), enabled, role = Role.Button) {
            onOpen()
            onClick()
        },
        end = { FtIcon("angle-right", null, Modifier.size(21.6.dp), Otx.colors.textTertiary) },
        control = control,
    )
}
