package org.opentubex.app.library

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth
import java.time.chrono.IsoChronology
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.time.format.FormatStyle
import java.time.format.TextStyle
import java.time.temporal.TemporalAdjusters
import java.time.temporal.WeekFields
import java.util.Locale
import org.opentubex.app.core.Translations
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtButtonGroup
import org.opentubex.app.design.FtCompactSheet
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.Otx
import org.opentubex.app.design.OutlinedFrame
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.scrollsWithBar
import org.opentubex.app.design.tabular
import org.opentubex.app.design.usesKeys

/** The weeks that a month can touch, which all months show so that the calendar keeps its size. */
private const val WEEKS = 6

/**
 * A day, which a calendar picks. Days cross to the core as `YYYY-MM-DD`, and no
 * day is an empty text.
 *
 * @param emptyLabel shows while there is no day
 */
@Composable
internal fun DateField(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    emptyLabel: String = "",
    min: String = "",
    max: String = "",
    isError: Boolean = false,
) {
    var isOpen by rememberSaveable { mutableStateOf(false) }
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val locale = Locale.forLanguageTag(Translations.catalog.locale)
    val shown = remember(value, locale) { parseDay(value)?.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(locale).withChronology(IsoChronology.INSTANCE)) }
    OutlinedFrame(label, "calendar-days", isOpen, isError, enabled = true, modifier) {
        Row(
            Modifier
                .fillMaxWidth()
                .pressSurface(interactions, PressStyle(Color.Transparent, colors.text.copy(alpha = 0.04f), colors.text.copy(alpha = 0.08f), radius = 4.dp * Otx.shapes.roundness, focus = colors.primary))
                .clickable(interactions, indication = null, role = Role.DropdownList) { isOpen = true }
                .semantics {
                    contentDescription = label
                    stateDescription = shown ?: emptyLabel
                }
                .padding(start = 16.dp, end = 10.dp),
            Arrangement.spacedBy(8.dp),
            Alignment.CenterVertically,
        ) {
            Text(shown ?: emptyLabel, Modifier.weight(1f), if (shown == null) colors.textTertiary else colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.field)
            FtIcon("angle-down", null, Modifier.size(20.dp), colors.textTertiary)
        }
    }
    if (isOpen) FtCompactSheet(label, { isOpen = false }) { close ->
        Calendar(parseDay(value), parseDay(min), parseDay(max), locale) { day ->
            onChange(day?.toString().orEmpty())
            close()
        }
    }
}

private fun parseDay(value: String): LocalDate? = try {
    if (value.isEmpty()) null else LocalDate.parse(value)
} catch (error: DateTimeParseException) {
    null
}

@Composable
private fun ColumnScope.Calendar(selected: LocalDate?, min: LocalDate?, max: LocalDate?, locale: Locale, onPick: (LocalDate?) -> Unit) {
    val today = remember { LocalDate.now() }
    var month by remember { mutableStateOf(YearMonth.from(selected ?: max?.takeIf { it < today } ?: today)) }
    var picksMonth by remember { mutableStateOf(false) }
    fun offers(day: LocalDate) = (min == null || day >= min) && (max == null || day <= max)
    fun closest(day: LocalDate) = if (min != null && day < min) min else if (max != null && day > max) max else day
    fun offers(month: YearMonth) = (min == null || month >= YearMonth.from(min)) && (max == null || month <= YearMonth.from(max))
    val step: (Long) -> YearMonth = { if (picksMonth) month.plusYears(it) else month.plusMonths(it) }
    // A step of a year can end in it, before or after the first or last month.
    fun canStep(by: Long) = if (picksMonth) (1..12).any { offers(YearMonth.of(step(by).year, it)) } else offers(step(by))

    BoxWithConstraints(Modifier.weight(1f, fill = false).scrollsWithBar().padding(horizontal = 16.dp).align(Alignment.CenterHorizontally)) {
        val cell = min(48.dp, maxWidth / 7)
        Column(Modifier.width(cell * 7)) {
            Row(Modifier.fillMaxWidth().heightIn(min = cell), verticalAlignment = Alignment.CenterVertically) {
                val title = if (picksMonth) month.year.toString() else month.format(DateTimeFormatter.ofPattern("LLLL yyyy", locale)).replaceFirstChar { it.titlecase(locale) }
                val turn by animateFloatAsState(if (picksMonth) 180f else 0f, Otx.motion.defaultSpatial(), label = "arrow")
                Cell(title, t("Date Picker.Choose Month"), Modifier.heightIn(min = cell), onClick = { picksMonth = !picksMonth }) {
                    Row(Modifier.padding(start = 12.dp, end = 10.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                        Text(title, maxLines = 1, style = Otx.type.label.copy(fontWeight = FontWeight.SemiBold))
                        FtIcon("angle-down", null, Modifier.size(16.dp).graphicsLayer { rotationZ = turn }, Otx.colors.textTertiary)
                    }
                }
                Spacer(Modifier.weight(1f))
                val unit = if (picksMonth) "Year" else "Month"
                FtIconButton("angle-left", t("Date Picker.Previous $unit"), { month = step(-1) }, size = cell, iconSize = 18.dp, enabled = canStep(-1), tint = Otx.colors.textSecondary)
                FtIconButton("angle-right", t("Date Picker.Next $unit"), { month = step(1) }, size = cell, iconSize = 18.dp, enabled = canStep(1), tint = Otx.colors.textSecondary)
            }
            if (picksMonth) Months(month, cell, locale, ::offers) {
                month = it
                picksMonth = false
            } else Days(month, selected, today, closest(month.atDay((selected ?: today).dayOfMonth.coerceAtMost(month.lengthOfMonth()))), cell, locale, ::offers, onPick) { day ->
                closest(day).also { month = YearMonth.from(it) }
            }
        }
    }
    FtButtonGroup(Modifier.fillMaxWidth().padding(start = 12.dp, top = 4.dp, end = 12.dp, bottom = 12.dp)) {
        FtButton(t("Date Picker.Clear"), { onPick(null) }, icon = "xmark", variant = ButtonVariant.Text, enabled = selected != null)
        FtButton(t("Date Picker.Today"), { onPick(today) }, icon = "calendar-day", variant = ButtonVariant.Text, enabled = offers(today))
    }
}

/** Where Home, End, Page Up and Page Down lead from a day, see `handleGridKeydown` in FtDatePicker.vue. Null for other keys. */
private fun LocalDate.after(event: KeyEvent, firstWeekday: DayOfWeek): LocalDate? {
    if (event.isCtrlPressed || event.isAltPressed) return null
    val months = if (event.isShiftPressed) 12L else 1L
    return when (event.key) {
        Key.MoveHome -> with(TemporalAdjusters.previousOrSame(firstWeekday))
        Key.MoveEnd -> with(TemporalAdjusters.nextOrSame(firstWeekday.minus(1)))
        Key.PageUp -> minusMonths(months)
        Key.PageDown -> plusMonths(months)
        else -> null
    }
}

/**
 * @param start where keys start
 * @param onMove shows the month of the day that a key leads to, and returns the closest one that can be picked
 */
@Composable
private fun Days(
    month: YearMonth, selected: LocalDate?, today: LocalDate, start: LocalDate, cell: Dp, locale: Locale,
    offers: (LocalDate) -> Boolean, onPick: (LocalDate) -> Unit, onMove: (LocalDate) -> LocalDate,
) = Column {
    val firstWeekday = remember(locale) { WeekFields.of(locale).firstDayOfWeek }
    val byKeys = usesKeys()
    /** The day that keys lead to, until it has the focus. */
    var target by remember { mutableStateOf(start.takeIf { byKeys }) }
    val first = month.atDay(1).let { it.minusDays(((it.dayOfWeek.value - firstWeekday.value + 7) % 7).toLong()) }
    val spoken = remember(locale) { DateTimeFormatter.ofLocalizedDate(FormatStyle.FULL).withLocale(locale) }
    Row(Modifier.clearAndSetSemantics { }) {
        for (offset in 0L until 7L) Box(Modifier.size(cell, 32.dp), Alignment.Center) {
            Text(firstWeekday.plus(offset).getDisplayName(TextStyle.NARROW_STANDALONE, locale), color = Otx.colors.textTertiary, style = Otx.type.captionStrong)
        }
    }
    for (week in 0L until WEEKS) Row {
        for (offset in 0L until 7L) {
            val day = first.plusDays(week * 7 + offset)
            val isSelected = day == selected
            val focus = remember(day) { FocusRequester() }
            if (day == target) LaunchedEffect(day) {
                focus.requestFocus()
                target = null
            }
            val keys = Modifier.focusRequester(focus).onPreviewKeyEvent { event ->
                val next = if (event.type == KeyEventType.KeyDown) day.after(event, firstWeekday) else null
                if (next != null) target = onMove(next)
                next != null
            }
            Cell(
                day.toString(), day.format(spoken), keys.size(cell).padding(2.dp), isSelected, isToday = day == today, isEnabled = offers(day), onClick = { onPick(day) },
            ) {
                Text(
                    day.dayOfMonth.toString(),
                    color = if (isSelected) Otx.colors.onPrimary else if (YearMonth.from(day) == month) Otx.colors.text else Otx.colors.textTertiary,
                    style = Otx.type.label.copy(fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Normal).tabular(),
                )
            }
        }
    }
}

@Composable
private fun Months(shown: YearMonth, cell: Dp, locale: Locale, offers: (YearMonth) -> Boolean, onPick: (YearMonth) -> Unit) = Column(Modifier.height(32.dp + cell * WEEKS), Arrangement.SpaceEvenly) {
    for (row in (1..12).chunked(3)) Row {
        for (number in row) {
            val month = YearMonth.of(shown.year, number)
            val isSelected = month == shown
            Cell(month.toString(), month.format(DateTimeFormatter.ofPattern("LLLL yyyy", locale)), Modifier.weight(1f).height(48.dp).padding(horizontal = 4.dp), isSelected, isEnabled = offers(month), onClick = { onPick(month) }) {
                Text(month.month.getDisplayName(TextStyle.SHORT_STANDALONE, locale), color = if (isSelected) Otx.colors.onPrimary else Otx.colors.text, maxLines = 1, style = Otx.type.label)
            }
        }
    }
}

@Composable
private fun Cell(
    key: String,
    label: String,
    modifier: Modifier,
    isSelected: Boolean = false,
    isToday: Boolean = false,
    isEnabled: Boolean = true,
    onClick: () -> Unit,
    content: @Composable () -> Unit,
) = key(key) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val rest = if (isSelected) colors.primary else Color.Transparent
    val ink = if (isSelected) colors.onPrimary else colors.text
    val style = PressStyle(
        rest, PressStyle.stateLayer(rest, ink, 0.08f), PressStyle.stateLayer(rest, ink, 0.12f), radius = 24.dp, pressedRadius = 12.dp * Otx.shapes.roundness,
        border = if (isToday && !isSelected) colors.primary else Color.Transparent, focus = colors.primary, focusContrast = colors.focusContrast,
    )
    Box(
        modifier
            .alpha(if (isEnabled) 1f else 0.38f)
            .pressSurface(interactions, style, isSelected)
            .clickable(interactions, indication = null, enabled = isEnabled, role = Role.Button, onClick = onClick)
            .semantics {
                contentDescription = label
                selected = isSelected
            },
        Alignment.Center,
    ) { content() }
}
