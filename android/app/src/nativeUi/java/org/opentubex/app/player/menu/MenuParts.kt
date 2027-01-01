package org.opentubex.app.player.menu

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredHeight
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtSlider
import org.opentubex.app.design.FtSpinningIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.tabular
import org.opentubex.app.player.controls.OnVideo
import org.opentubex.app.player.controls.PlayerSurface
import org.opentubex.app.player.controls.crossedOut

/** The sizes of the menu, those of phonePlayerOptions.css and playerMenu.css. A fullscreen video has more room for it. */
@Immutable
internal data class MenuLook(
    val isGrid: Boolean, val tileWidth: Dp, val tileHeight: Dp, val tilePadding: Dp, val tileGap: Dp, val gap: Dp, val icon: Dp, val label: TextUnit, val value: TextUnit, val radius: Dp,
    val optionWidth: Dp, val optionHeight: Dp, val option: TextUnit, val padding: Dp, val headerIcon: Dp, val title: TextUnit, val action: TextUnit,
    /** Of the buttons below the content, whose labels are in the middle of a menu that covers the picture. */
    val footer: TextUnit, val footerHeight: Dp,
    /** How wide the entries get with the padding around them. Submenus take all the room. */
    val width: Dp, val isPopup: Boolean = false,
) {
    companion object {
        fun inline(isGrid: Boolean) = MenuLook(isGrid, 80.dp, 68.dp, 2.dp, 1.dp, 6.dp, 20.dp, 11.sp, 10.sp, 10.dp, 90.dp, 40.dp, 11.sp, 8.dp, 18.dp, 13.33.sp, 12.sp, 13.sp, 48.dp, 640.dp)
        fun large(isGrid: Boolean) = MenuLook(isGrid, 96.dp, 92.dp, 6.dp, 4.dp, 8.dp, 24.dp, 13.sp, 11.sp, 12.dp, 112.dp, 56.dp, 13.sp, 12.dp, 24.dp, 16.sp, 16.sp, 15.sp, 48.dp, if (isGrid) 880.dp else 640.dp)
        fun popup(isGrid: Boolean) = MenuLook(isGrid, 90.dp, 60.dp, 6.dp, 3.dp, 4.dp, 20.dp, 11.sp, 10.sp, 10.dp, 90.dp, 40.dp, 11.sp, 6.dp, 18.dp, 13.33.sp, 12.sp, 13.sp, 32.dp, 640.dp, isPopup = true)
    }
}

internal val LocalMenuLook = staticCompositionLocalOf { MenuLook.inline(true) }

internal val TILE = Color.White.copy(alpha = 0.07f)

@Composable
private fun activeFill() = Otx.colors.primary.copy(alpha = 0.42f)

/** Tiles of equal width that fill each row, and as many rows as they need. */
@Composable
internal fun TileGrid(minWidth: Dp, gap: Dp, modifier: Modifier = Modifier, content: @Composable () -> Unit) = Layout(content, modifier.fillMaxWidth()) { measurables, constraints ->
    val space = gap.roundToPx()
    val columns = max(1, (constraints.maxWidth + space) / (minWidth.roundToPx() + space)).coerceAtMost(max(1, measurables.size))
    val width = (constraints.maxWidth - space * (columns - 1)) / columns
    val rows = measurables.chunked(columns).map { row ->
        val height = row.maxOf { it.maxIntrinsicHeight(width) }
        row.map { it.measure(Constraints.fixed(width, height)) }
    }
    layout(constraints.maxWidth, rows.sumOf { it.first().height } + space * max(0, rows.size - 1)) {
        var top = 0
        for (row in rows) {
            row.forEachIndexed { index, tile -> tile.place(index * (width + space), top) }
            top += row.first().height + space
        }
    }
}

/**
 * Tiles of one size in rows that are centered, so that a row that is not full does not lean to one side.
 *
 * @param growsWithText whether a tile gets wider than the others for a long name
 */
@Composable
internal fun CenteredTiles(width: Dp, gap: Dp, modifier: Modifier = Modifier, growsWithText: Boolean = false, content: @Composable () -> Unit) = Layout(content, modifier.fillMaxWidth()) { measurables, constraints ->
    val space = gap.roundToPx()
    val least = width.roundToPx().coerceAtMost(constraints.maxWidth)
    val widths = measurables.map { if (growsWithText) it.maxIntrinsicWidth(Constraints.Infinity).coerceIn(least, constraints.maxWidth) else least }
    val rows = ArrayList<List<Int>>()
    var row = ArrayList<Int>()
    var used = 0
    for (index in measurables.indices) {
        if (row.isNotEmpty() && used + space + widths[index] > constraints.maxWidth) {
            rows.add(row)
            row = ArrayList()
            used = 0
        }
        used += widths[index] + if (row.isEmpty()) 0 else space
        row.add(index)
    }
    if (row.isNotEmpty()) rows.add(row)
    val placed = rows.map { indices ->
        val height = indices.maxOf { measurables[it].maxIntrinsicHeight(widths[it]) }
        indices.map { measurables[it].measure(Constraints.fixed(widths[it], height)) }
    }
    layout(constraints.maxWidth, placed.sumOf { it.first().height } + space * max(0, placed.size - 1)) {
        var top = 0
        for (tiles in placed) {
            var start = (constraints.maxWidth - tiles.sumOf { it.width } - space * (tiles.size - 1)) / 2
            for (tile in tiles) {
                tile.place(start, top)
                start += tile.width + space
            }
            top += tiles.first().height + space
        }
    }
}

/** Shares what is left of a row among parts of different widths, or puts them below each other when they do not fit. */
@Composable
internal fun SharedRow(gap: Dp, modifier: Modifier = Modifier, content: @Composable () -> Unit) = Layout(content, modifier.fillMaxWidth()) { measurables, constraints ->
    val space = gap.roundToPx()
    val widths = measurables.map { it.maxIntrinsicWidth(Constraints.Infinity) }
    val free = constraints.maxWidth - widths.sum() - space * (measurables.size - 1)
    val parts = measurables.mapIndexed { index, part -> part.measure(Constraints.fixedWidth(if (free < 0) constraints.maxWidth else widths[index] + free / measurables.size)) }
    val height = if (free < 0) parts.sumOf { it.height } + space * (parts.size - 1) else parts.maxOf { it.height }
    layout(constraints.maxWidth, height) {
        var start = 0
        var top = 0
        for (part in parts) {
            part.placeRelative(start, top)
            if (free < 0) top += part.height + space else start += part.width + space
        }
    }
}

/** Where the focus of keys goes when a page of the menu shows: to the picked option, or to the entry [from] whose submenu it comes. */
internal class MenuStart(val from: String?) {
    val focus = FocusRequester()
}

internal val LocalMenuStart = staticCompositionLocalOf { MenuStart(null) }

/** For an entry that opens the submenu [id]. */
@Composable
internal fun Modifier.menuStart(id: String?): Modifier = LocalMenuStart.current.let { if (id != null && id == it.from) focusRequester(it.focus) else this }

@Composable
private fun Modifier.menuStart(isPicked: Boolean): Modifier = LocalMenuStart.current.let { if (isPicked && it.from == null) focusRequester(it.focus) else this }

/** An entry of the menu, as a tile or a row. */
@Composable
internal fun MenuTile(item: MenuItem, isCrossedOut: Boolean = false, onClick: () -> Unit) {
    val look = LocalMenuLook.current
    if (!look.isGrid) return MenuRow(item, onClick)
    PlayerSurface(item.label, onClick, Modifier.menuStart(item.id).fillMaxWidth().heightIn(min = look.tileHeight), corner = look.radius, fill = if (item.isActive) activeFill() else TILE, isOn = item.isOn) {
        Column(
            Modifier.fillMaxWidth().padding(look.tilePadding).semantics { if (item.value != null) stateDescription = item.value },
            Arrangement.spacedBy(look.tileGap, Alignment.CenterVertically), Alignment.CenterHorizontally,
        ) {
            if (item.id == "autoplay") AutoplaySwitch(item.isOn == true)
            else if (item.isBusy) FtSpinningIcon("arrows-rotate", null, Modifier.size(look.icon), OnVideo)
            else FtIcon(item.icon, null, Modifier.size(look.icon).then(if (isCrossedOut) Modifier.crossedOut() else Modifier), OnVideo)
            Column(verticalArrangement = Arrangement.spacedBy(2.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(breakable(item.label), color = OnVideo, style = tileStyle(look.label), textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (item.value != null) Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(item.value, Modifier.weight(1f, fill = false), OnVideo.copy(alpha = 0.75f), style = tileStyle(look.value), textAlign = TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (item.mark != null) QualityMark(item.mark)
                }
            }
        }
        if (item.opensSubmenu) FoldedCorner(look.radius, Modifier.matchParentSize())
    }
}

@Composable
private fun tileStyle(size: TextUnit) = Otx.type.caption.copy(fontSize = size, lineHeight = size * 1.25f, fontWeight = FontWeight.Normal).tabular()

/** Lets a line end after a hyphen, as in the WebView, instead of cutting the word off. */
private fun breakable(name: String) = name.replace("-", "-\u200B")

/** Says that a tile opens a submenu, as a chevron does not fit into it. */
@Composable
private fun FoldedCorner(radius: Dp, modifier: Modifier) {
    val roundness = Otx.shapes.roundness
    val path = remember { Path() }
    Box(
        modifier.graphicsLayer { shape = RoundedCornerShape(radius * roundness); clip = true }.drawBehind {
            val side = (6 + 6 * roundness).dp.toPx()
            path.rewind()
            path.moveTo(size.width, size.height - side)
            path.lineTo(size.width, size.height)
            path.lineTo(size.width - side, size.height)
            path.close()
            drawPath(path, OnVideo.copy(alpha = 0.38f))
        },
    )
}

@Composable
private fun AutoplaySwitch(isOn: Boolean) = Box(
    Modifier.size(36.dp, 18.dp).clip(CircleShape).background(if (isOn) OnVideo else Color(0xFF424242)).padding(1.dp), if (isOn) Alignment.CenterEnd else Alignment.CenterStart,
) { FtIcon(if (isOn) "player:autoplayOn" else "player:autoplayOff", null, Modifier.size(16.dp), if (isOn) Color(0xFF0D0D0D) else OnVideo) }

@Composable
private fun MenuRow(item: MenuItem, onClick: () -> Unit) =
    PlayerSurface(item.label, onClick, Modifier.menuStart(item.id).fillMaxWidth().heightIn(min = 44.dp), corner = 10.dp, isOn = item.isOn) {
        Row(Modifier.fillMaxWidth().padding(start = 10.dp, end = if (item.opensSubmenu) 4.dp else 10.dp).padding(vertical = 8.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            if (item.isBusy) FtSpinningIcon("arrows-rotate", null, Modifier.size(24.dp), OnVideo)
            else FtIcon(if (item.id != "autoplay") item.icon else if (item.isOn == true) "player:autoplayOn" else "player:autoplayOff", null, Modifier.size(24.dp), OnVideo)
            Text(item.label, Modifier.weight(1f), OnVideo, style = Otx.type.label.copy(fontWeight = FontWeight.Normal), maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (item.value != null && item.isOn == null) Row(Modifier.widthIn(max = 160.dp), Arrangement.spacedBy(2.dp)) {
                Text(item.value, Modifier.weight(1f, fill = false), OnVideo, style = Otx.type.caption.copy(fontSize = 12.sp, lineHeight = 16.sp, fontWeight = FontWeight.Normal).tabular(), maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (item.mark != null) QualityMark(item.mark)
            }
            if (item.isOn != null) Toggle(item.isOn)
            if (item.opensSubmenu) FtIcon("angle-right", null, Modifier.offset(x = 2.dp).size(24.dp), OnVideo)
        }
    }

/** The app's switch in the colors of the menu, which is always dark. */
@Composable
private fun Toggle(isOn: Boolean) {
    val fill = if (isOn) Otx.colors.primary else Color.White.copy(alpha = 0.08f)
    val line = if (isOn) Otx.colors.primary else Color.White.copy(alpha = 0.7f)
    val shape = Otx.shapes.full
    Box(Modifier.size(34.dp, 20.dp).clip(shape).background(fill).border(2.dp, line, shape).padding(3.dp), if (isOn) Alignment.CenterEnd else Alignment.CenterStart) {
        Box(Modifier.size(14.dp).clip(CircleShape).background(if (isOn) Otx.colors.onPrimary else Color.White.copy(alpha = 0.7f)), Alignment.Center) {
            FtIcon(if (isOn) "check" else "xmark", null, Modifier.size(11.dp), if (isOn) Otx.colors.primary else Color(0xFF1C1C1C))
        }
    }
}

/**
 * A choice of a submenu, of which one is picked. Picking one leads back to the page before.
 *
 * @param mark stands beside the upper end of the name
 * @param opens the submenu of one that leads to a page of its own
 * @param closes false for one that has to load first, whose [onPick] leads back
 */
@Composable
internal fun MenuOption(label: String, isPicked: Boolean?, maxLines: Int = 2, mark: String? = null, swatch: Color? = null, isWide: Boolean = false, opens: String? = null, closes: Boolean = true, onPick: () -> Unit = {}) {
    val look = LocalMenuLook.current
    val controls = LocalControls.current
    val onClick = { onPick(); if (opens != null) controls.openSubmenu(opens) else if (closes) controls.closeSubmenu() }
    val place = remember { BringIntoViewRequester() }
    if (isPicked == true) LaunchedEffect(Unit) { place.bringIntoView() }
    if (look.isGrid) PlayerSurface(label, onClick, Modifier.menuStart(isPicked == true).menuStart(opens).heightIn(min = look.optionHeight).bringIntoViewRequester(place), corner = look.radius, fill = if (isPicked == true) activeFill() else TILE, isOn = isPicked) {
        Row(Modifier.padding(horizontal = if (isWide) 12.dp else 4.dp, vertical = 6.dp), Arrangement.spacedBy(if (swatch != null) 6.dp else 4.dp), Alignment.CenterVertically) {
            if (swatch != null) Swatch(swatch)
            Text(breakable(label), Modifier.weight(1f, fill = false), OnVideo, style = tileStyle(look.option), textAlign = TextAlign.Center, maxLines = maxLines, overflow = TextOverflow.Ellipsis)
            if (mark != null) QualityMark(mark, Modifier.offset(y = (-5.5).dp))
        }
    }
    else PlayerSurface(label, onClick, Modifier.menuStart(isPicked == true).menuStart(opens).fillMaxWidth().heightIn(min = 38.dp).bringIntoViewRequester(place), corner = 10.dp, isOn = isPicked) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            Box(Modifier.size(18.dp)) { if (isPicked == true) FtIcon("check", null, Modifier.size(18.dp), OnVideo) }
            Row(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                Text(label, Modifier.weight(1f, fill = false), OnVideo, style = Otx.type.label.copy(fontWeight = FontWeight.Normal).tabular(), maxLines = maxLines, overflow = TextOverflow.Ellipsis)
                if (mark != null) QualityMark(mark)
            }
            if (swatch != null) Swatch(swatch)
        }
    }
}

@Composable
private fun QualityMark(text: String, modifier: Modifier = Modifier) = Text(text, modifier, Color.Red, style = Otx.type.caption.copy(fontSize = 10.sp, lineHeight = 10.sp, fontWeight = FontWeight.Normal), maxLines = 1)

@Composable
private fun Swatch(color: Color) = Box(Modifier.size(18.dp).clip(CircleShape).background(color).border(1.dp, Color.White.copy(alpha = 0.5f), CircleShape))

/** The choices of a submenu below each other, or side by side in the grid. */
@Composable
internal fun Options(modifier: Modifier = Modifier, growsWithText: Boolean = false, content: @Composable () -> Unit) {
    val look = LocalMenuLook.current
    if (look.isGrid) CenteredTiles(look.optionWidth, look.gap, modifier, growsWithText, content) else Column(modifier.fillMaxWidth()) { content() }
}

/**
 * A value on a scale, with buttons for single steps and a few usual values.
 * Only picking one of those leads back to the page before.
 *
 * @param fillsRow whether the usual values share one row, for short names
 * @param picked which usual value is on, if not the shown one
 * @param resetName a choice beside the usual values, which is on while [picked] is null
 * @param canDecrease for a scale whose least value is not set yet, which the button for less then sets
 */
@Composable
internal fun ColumnScope.ScaleMenu(
    label: String, value: Float, range: ClosedFloatingPointRange<Float>, step: Float, presets: List<Float>, format: (Float) -> String, presetName: (Float) -> String = format, fillsRow: Boolean = false,
    picked: Float? = value, resetName: String? = null, onReset: () -> Unit = {}, canDecrease: Boolean = value > range.start + 0.001f, onPick: (Float) -> Unit,
) {
    val controls = LocalControls.current
    var dragged by remember(value) { mutableStateOf<Float?>(null) }
    val shown = dragged ?: value
    fun snapped(next: Float) = ((next / step).roundToInt() * step).coerceIn(range)
    Column(Modifier.align(Alignment.CenterHorizontally).widthIn(max = 640.dp).fillMaxWidth().padding(horizontal = 10.dp).padding(top = 8.dp, bottom = 4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(format(shown), Modifier.padding(top = 2.dp, bottom = 10.dp), OnVideo, style = Otx.type.sheetTitle.copy(fontSize = 22.sp, lineHeight = 28.sp, fontWeight = FontWeight.Medium).tabular(), maxLines = 1)
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
            StepButton("−", "−${format(step)}", isEnabled = canDecrease) { onPick(snapped(shown - step)) }
            FtSlider(
                label, value.coerceIn(range), onPick, range, step, Modifier.weight(1f).height(28.dp).requiredHeight(40.dp), onPreview = { dragged = it }, format = format, showsValue = false,
                drawTrack = { drawScale(it) },
            )
            StepButton("+", "+${format(step)}", isEnabled = shown < range.endInclusive - 0.001f) { onPick(snapped(shown + step)) }
        }
    }
    if (presets.isEmpty()) return
    val pills = @Composable { modifier: Modifier ->
        if (resetName != null) Pill(resetName, picked == null, modifier) { onReset(); controls.closeSubmenu() }
        for (preset in presets) Pill(presetName(preset), picked != null && abs(preset - picked) < 0.005f, modifier) { onPick(preset); controls.closeSubmenu() }
    }
    val frame = Modifier.fillMaxWidth().padding(horizontal = 10.dp).padding(top = 6.dp, bottom = 10.dp)
    if (fillsRow) Row(frame, Arrangement.spacedBy(6.dp)) { pills(Modifier.weight(1f)) }
    else CenteredTiles(0.dp, 6.dp, frame, growsWithText = true) { pills(Modifier) }
}

/** A round track, filled up to the thumb. */
private fun DrawScope.drawScale(fraction: Float) {
    val height = 4.dp.toPx()
    val radius = 6.dp.toPx()
    val top = (size.height - height) / 2
    val x = radius + (size.width - 2 * radius) * fraction
    drawRoundRect(Color.White.copy(alpha = 0.5f), Offset(0f, top), Size(size.width, height), CornerRadius(height / 2))
    drawRoundRect(OnVideo, Offset(0f, top), Size(x, height), CornerRadius(height / 2))
    drawCircle(OnVideo, radius, Offset(x, size.height / 2))
}

@Composable
private fun StepButton(sign: String, label: String, isEnabled: Boolean, onClick: () -> Unit) =
    PlayerSurface(label, onClick, Modifier.size(28.dp).alpha(if (isEnabled) 1f else 0.35f).border(1.dp, Color.White.copy(alpha = 0.5f), CircleShape), corner = 14.dp, enabled = isEnabled) {
        Text(sign, color = OnVideo, style = Otx.type.label.copy(fontSize = 14.sp, lineHeight = 14.sp, fontWeight = FontWeight.Normal), maxLines = 1)
    }

@Composable
private fun Pill(label: String, isPicked: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val shape = Otx.shapes.corner(20.dp)
    PlayerSurface(
        label, onClick, modifier.menuStart(isPicked).heightIn(min = 31.dp).then(if (isPicked) Modifier.border(1.dp, Otx.colors.primary, shape) else Modifier), corner = 20.dp, fill = if (isPicked) activeFill() else Color.White.copy(alpha = 0.1f), isOn = isPicked,
    ) { Text(label, Modifier.padding(if (modifier === Modifier) 15.dp else 4.dp, 6.5.dp), OnVideo, style = Otx.type.label.copy(fontSize = 14.sp, lineHeight = 18.sp, fontWeight = FontWeight.Normal, letterSpacing = 0.sp), textAlign = TextAlign.Center, softWrap = false, maxLines = 1) }
}

@Composable
internal fun MenuNote(text: String, modifier: Modifier = Modifier) = Text(text, modifier, OnVideo, style = Otx.type.caption.copy(fontSize = 12.sp, lineHeight = 18.sp, fontWeight = FontWeight.Normal))

/** Text that leads elsewhere, in the header of a submenu. */
@Composable
internal fun HeaderLink(label: String, opens: String) = LocalControls.current.let { controls -> PlayerSurface(label, { controls.openSubmenu(opens) }, Modifier.menuStart(opens).heightIn(min = 36.dp), corner = 12.dp) {
    val look = LocalMenuLook.current
    val size = look.action.let { if (it == 12.sp) 14.sp else it }
    Text(label, Modifier.padding(start = 8.dp, end = if (look.isPopup) 10.dp else 8.dp), OnVideo, style = Otx.type.label.copy(fontSize = size, fontWeight = FontWeight.Normal, textDecoration = TextDecoration.Underline), maxLines = 1)
} }

/** What the header of a submenu offers for all of its content. */
@Composable
internal fun HeaderButton(icon: String, label: String, onClick: () -> Unit) {
    val look = LocalMenuLook.current
    PlayerSurface(label, onClick, Modifier.heightIn(min = if (look.isPopup) 28.dp else 36.dp), corner = 18.dp) {
        Row(Modifier.padding(horizontal = if (look.isPopup) 8.dp else 12.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
            FtIcon(icon, null, Modifier.size(iconSizeFor(look.action)), OnVideo)
            Text(label, color = OnVideo, style = Otx.type.label.copy(fontSize = look.action, fontWeight = FontWeight.Normal), maxLines = 1)
        }
    }
}

/** Buttons that form one pill, of which one is picked, in the header of a submenu. */
@Composable
internal fun HeaderSwitcher(choices: List<Pair<String, String>>, picked: String?, onPick: (String) -> Unit) {
    val look = LocalMenuLook.current
    val size = look.action
    val back = Color.White.copy(alpha = 0.1f)
    Row(if (look.isPopup) Modifier.background(back, Otx.shapes.full).padding(2.dp) else Modifier.clip(Otx.shapes.full), Arrangement.spacedBy(if (look.isPopup) 2.dp else 0.dp)) {
        for ((id, name) in choices) PlayerSurface(
            name, { onPick(id) }, Modifier.heightIn(min = if (look.isPopup) 24.dp else 36.dp), corner = if (look.isPopup) 12.dp else 0.dp,
            fill = if (id == picked) Otx.colors.primary.copy(alpha = 0.48f) else if (look.isPopup) Color.Transparent else back, isOn = id == picked,
        ) {
            Text(name, Modifier.padding(horizontal = if (look.isPopup) 10.dp else 16.dp), OnVideo, style = Otx.type.caption.copy(fontSize = size, fontWeight = FontWeight.Normal), maxLines = 1)
        }
    }
}
