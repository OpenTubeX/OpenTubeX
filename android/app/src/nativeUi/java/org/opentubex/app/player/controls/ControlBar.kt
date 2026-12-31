package org.opentubex.app.player.controls

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.abs
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.Settings
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.tabular
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.menu.PlayerActions
import org.opentubex.app.player.menu.qualityMark
import org.opentubex.app.player.model.PlayerModel
import org.opentubex.app.player.stage.Fullscreen
import org.opentubex.app.player.stage.PipWindow
import org.opentubex.app.player.stage.PlayerStage

/** What gives way when the row is too narrow, one after the other. */
@Immutable
private data class Fit(
    val hidesHighlightLabel: Boolean = false,
    val hidesChapterChevron: Boolean = false,
    val compactsChapter: Boolean = false,
    val stacksTimes: Boolean = false,
    val tightensTimes: Boolean = false,
    val hidden: Set<String> = emptySet(),
) {
    companion object {
        /** The order of useAdaptiveControlPanelLayout.js. */
        val STEPS: List<Fit> = buildList {
            add(Fit())
            add(last().copy(hidesHighlightLabel = true))
            add(last().copy(hidesChapterChevron = true))
            add(last().copy(compactsChapter = true))
            add(last().copy(stacksTimes = true))
            add(last().copy(tightensTimes = true))
            for (id in listOf("pictureInPicture", "captions", "rotateScreen", "timestampMarker")) add(last().copy(hidden = last().hidden + id))
        }
    }
}

/** The chapter's title narrows to the first width before its button drops the chevron, and to the second before it turns into an icon. */
private val MIN_CHAPTER_TITLE_WIDTH_WITH_CHEVRON = 60.dp
private val MIN_CHAPTER_TITLE_WIDTH = 36.dp

/** The IDs of the setting `controlBarButtons` that phones and tablets show. */
private val BAR_BUTTONS = setOf("timestampMarker", "captions", "menu", "rotateScreen", "fullscreen", "pictureInPicture")
val DEFAULT_BAR_BUTTONS = listOf("chapters", "captions", "pictureInPicture", "menu", "rotateScreen", "fullscreen")

@Composable
internal fun rememberBarButtons(): List<String> {
    val saved by rememberSetting("controlBarButtons", DEFAULT_BAR_BUTTONS)
    return if ("menu" in saved) saved else saved + "menu"
}

/** What a finger reaches without looking. */
internal val BAR_HEIGHT = 56.dp

/** The row of buttons below the seek bar. */
@Composable
internal fun ControlBar(model: PlayerModel, state: PlayerState, isFullscreen: Boolean, isLandscape: Boolean, isTv: Boolean, showsOnlyTime: Boolean, modifier: Modifier = Modifier) {
    val isGlass by rememberSetting("useFrostedGlassPlayerUi", !isTv)
    val buttons = rememberBarButtons()
    val showsQuickSpeeds by rememberSetting("useQuickPlaybackSpeedBar", false)
    val showsRotate by rememberSetting("showRotateScreenButton", false)
    val takesNotes by rememberSetting("enableTimestampNotes", false)
    val actions = PlayerActions(model)
    val shown = buttons.filter { id ->
        id in BAR_BUTTONS && when (id) {
            "timestampMarker" -> takesNotes && !state.isLive
            "rotateScreen" -> showsRotate && isFullscreen
            "pictureInPicture" -> PipWindow.isSupported && !model.isAudioOnly(state)
            "captions" -> model.captions.choices.isNotEmpty()
            "fullscreen" -> !isTv
            else -> true
        }
    }
    val highlight = model.sponsorBlock.highlight
    val speedIsAdjustable = !state.isLive || state.isSeekable && model.seeking.secondsBehindLive > 0

    val others by animateFloatAsState(if (showsOnlyTime) 0f else 1f, tween(150), label = "others")
    val fades = Modifier.graphicsLayer { alpha = others }

    // The first arrangement that fits is measured with the real texts.
    SubcomposeLayout(modifier.fillMaxWidth().height(BAR_HEIGHT)) { constraints ->
        val row = @Composable { fit: Fit, showsOthers: Boolean, narrowsTitle: Boolean ->
            Row(Modifier.height(BAR_HEIGHT), verticalAlignment = Alignment.CenterVertically) {
                TimeDisplay(model, state, isGlass, fit.stacksTimes, fit.tightensTimes)
                if (showsOthers) Row(fades, verticalAlignment = Alignment.CenterVertically) {
                    // Without a limit, a weight would leave it no width at all.
                    if ("chapters" in buttons && model.chapters.isNotEmpty()) ChapterButton(model, isGlass, fit, narrowsTitle, if (narrowsTitle) Modifier else Modifier.weight(1f, fill = false))
                    if (highlight != null) HighlightButton(isGlass, showsLabel = model.sponsorBlock.showsHighlightLabel && !fit.hidesHighlightLabel) { model.sponsorBlock.skipToHighlight() }
                }
            }
        }
        val end = @Composable { fit: Fit ->
            Row(Modifier.height(BAR_HEIGHT).barGlass(isGlass, Glass.Buttons), verticalAlignment = Alignment.CenterVertically) {
                for (id in shown) if (id !in fit.hidden) BarButton(id, model, state, actions, isFullscreen, isLandscape)
            }
        }
        val loose = Constraints(maxHeight = constraints.maxHeight)
        val quick = if (showsQuickSpeeds && speedIsAdjustable) subcompose("speeds") { Box(fades) { if (others > 0f) QuickSpeedBar(model, state, isGlass) } } else emptyList()
        val reservedQuick = if (quick.isEmpty()) 0 else minOf(180.dp.roundToPx(), quick.sumOf { it.maxIntrinsicWidth(constraints.maxHeight) }) + 7.dp.roundToPx()
        val leastStartWidths = HashMap<Fit, Int>()
        fun fits(key: String, fit: Fit): Boolean {
            val startWidth = subcompose("start$key") { row(fit, true, true) }.sumOf { it.measure(loose).width }
            val endWidth = subcompose("end$key") { end(fit) }.sumOf { it.measure(loose).width }
            leastStartWidths[fit] = startWidth
            return startWidth + endWidth + reservedQuick <= constraints.maxWidth
        }
        var chosen = Fit.STEPS.withIndex().firstOrNull { (index, fit) -> fits("$index", fit) }?.value ?: Fit.STEPS.last()
        // Stacked times and what moved into the menu can leave the chapter's title and the time their room again.
        if (chosen.stacksTimes) {
            val restored = listOf<(Fit) -> Fit>({ it.copy(compactsChapter = false) }, { it.copy(tightensTimes = false) }, { it.copy(hidesChapterChevron = false) })
            restored.forEachIndexed { index, restore ->
                val fit = restore(chosen)
                if (fit != chosen && fits("-restored$index", fit)) chosen = fit
            }
        }
        val endPart = if (others == 0f) emptyList() else subcompose("end") { Box(fades) { end(chosen) } }.map { it.measure(loose.copy(maxWidth = constraints.maxWidth)) }
        val endWidth = endPart.sumOf { it.width }
        val startRoom = maxOf(constraints.maxWidth - endWidth - reservedQuick, leastStartWidths.getValue(chosen))
        val startPart = subcompose("start") { row(chosen, others > 0f, false) }.map { it.measure(loose.copy(maxWidth = startRoom)) }
        val startWidth = startPart.sumOf { it.width }
        val quickPart = quick.map { it.measure(loose.copy(maxWidth = (constraints.maxWidth - startWidth - endWidth - 7.dp.roundToPx()).coerceAtLeast(0))) }
        layout(constraints.maxWidth, constraints.maxHeight) {
            startPart.forEach { it.place(0, 0) }
            endPart.forEach { it.place(constraints.maxWidth - endWidth, 0) }
            quickPart.forEach { it.place(constraints.maxWidth - endWidth - it.width - 7.dp.roundToPx(), 0) }
        }
    }
}

@Composable
private fun BarButton(id: String, model: PlayerModel, state: PlayerState, actions: PlayerActions, isFullscreen: Boolean, isLandscape: Boolean) {
    when (id) {
        "timestampMarker" -> PlayerButton("player:timestampMarker", t("Video.Player.Timestamp Notes.Add Marker"), actions::addMarker, size = BAR_HEIGHT)
        "captions" -> {
            val isOn = model.captions.selected != null
            PlayerButton(
                if (isOn) "player:captions" else "player:captionsOutlined", t("Settings.Player Settings.Caption Appearance.Captions"), { model.captions.toggle(); model.controls.touch() },
                size = BAR_HEIGHT, isOn = isOn, isCrossedOut = !isOn, onLongClick = { model.controls.openMenu(ControlsState.ROOT, "captions") },
            )
        }
        "menu" -> Box(Modifier.onGloballyPositioned { button -> model.controls.menuEnd = button.boundsInWindow().right }) {
            PlayerButton("player:menu", t("Video.More Options"), { model.controls.openMenu() }, size = BAR_HEIGHT)
            qualityMark(state)?.let { mark ->
                Text(
                    mark, Modifier.align(Alignment.TopEnd).padding(top = 10.dp, end = 4.dp).background(Color.Red, RoundedCornerShape(2.dp)).padding(1.dp), OnVideo,
                    style = Otx.type.caption.copy(fontSize = 10.sp, lineHeight = 10.sp, fontWeight = FontWeight.Bold), maxLines = 1,
                )
            }
        }
        "rotateScreen" -> PlayerButton("screen-rotation", t(if (isLandscape) "Video.Player.Rotate Screen" else "Video.Player.Rotate to Landscape"), { PlayerStage.fullscreen.rotate(isLandscape) }, size = BAR_HEIGHT)
        "fullscreen" -> {
            val rule by rememberSetting("fullscreenLandscapeRotation", "always")
            val fullscreen = PlayerStage.fullscreen
            val isWide = !model.showsArtwork(state) && (state.video?.aspectRatio ?: 0f) > 1
            if (fullscreen.buttonTurns(isWide, isLandscape, rule)) PlayerButton("player:fullscreen", t("Video.Player.Rotate to Landscape"), fullscreen::turn, size = BAR_HEIGHT)
            else PlayerButton(if (isFullscreen) "player:compress" else "player:fullscreen", t("Settings.Interface Customizer.Fullscreen"), { fullscreen.toggle(Fullscreen.Origin.Button) }, size = BAR_HEIGHT, isOn = isFullscreen)
        }
        "pictureInPicture" -> PlayerButton("player:pictureInPicture", t("KeyboardShortcutPrompt.Picture in Picture"), actions::enterPictureInPicture, size = BAR_HEIGHT)
    }
}

/** The elapsed or, after a tap, the remaining time and the length, also at the playback speed. A live stream says how far behind it is, and goes live. */
@Composable
private fun TimeDisplay(model: PlayerModel, state: PlayerState, isGlass: Boolean, isStacked: Boolean, isTight: Boolean) {
    val showsRemaining = model.controls.showsRemainingTime
    val seeking = model.seeking
    val duration = state.durationSeconds
    val style = Otx.type.supporting.copy(fontSize = 13.sp).tabular()
    val behind = seeking.secondsBehindLive
    val isAtEdge = state.isLive && behind <= 0 && seeking.target == null
    val adjusts by rememberSetting("showPlaybackRateAdjustedTimestamp", false)
    PlayerSurface(
        label = if (state.isLive) t("Video.Live") else "${formatTime(seeking.shownSecond)} / ${formatTime(duration ?: 0.0)}",
        onClick = { if (state.isLive) model.controller.goToLive() else model.controls.showsRemainingTime = !showsRemaining; model.controls.touch() },
        modifier = Modifier.height(BAR_HEIGHT).padding(end = 7.dp).barGlass(isGlass),
        enabled = !isAtEdge,
    ) {
        val padding = if (isTight) 6.dp else if (isGlass) 13.dp else 8.dp
        when {
            state.isLive -> Row(Modifier.padding(horizontal = padding), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                Box(Modifier.size(8.dp).clip(CircleShape).background(if (isAtEdge) Color(0xFFFF2222) else Color.White.copy(alpha = 0.6f)))
                Text(if (isAtEdge) t("Video.Live") else "-${formatTime(seeking.target?.let { (duration ?: it) - it } ?: behind)}", style = style, color = OnVideo, maxLines = 1)
            }
            else -> {
                fun times(position: Double, length: Double, showsHours: Boolean) =
                    (if (showsRemaining) "-${formatTime(length - position, showsHours = showsHours)}" else formatTime(position, showsHours = showsHours)) + " / ${formatTime(length)}"
                val length = duration ?: model.page.duration
                val position = (seeking.target ?: seeking.shownSecond).coerceIn(0.0, maxOf(length, 0.0))
                // As many places as the length has, so that the time does not get wider.
                val regular = times(position, length, showsHours = length >= 3600)
                val rate = state.speed
                val adjusted = if (adjusts && abs(rate - 1f) >= 0.01f && duration != null) "(${times(position / rate, length / rate, showsHours = false)})" else null
                if (isStacked && adjusted != null) Column(Modifier.padding(horizontal = padding)) {
                    // Both have to fit into the row, however large the system's text is.
                    val height = with(LocalDensity.current) { minOf(15.sp.toDp(), 18.dp).toSp() }
                    val line = style.copy(fontSize = height * (13f / 15), lineHeight = height)
                    Text(regular, style = line, color = OnVideo, maxLines = 1)
                    Text(adjusted, style = line, color = OnVideo, maxLines = 1)
                }
                else Row(Modifier.padding(horizontal = padding), Arrangement.spacedBy(10.dp)) {
                    Text(regular, style = style, color = OnVideo, maxLines = 1)
                    if (adjusted != null) Text(adjusted, style = style, color = OnVideo, maxLines = 1)
                }
            }
        }
    }
}

/** The current chapter, whose title takes the room that is left, or with [narrowsTitle] the least that it needs. */
@Composable
private fun ChapterButton(model: PlayerModel, isGlass: Boolean, fit: Fit, narrowsTitle: Boolean, modifier: Modifier) {
    val isOpen = if (PlayerStage.fullscreen.isActive) PlayerStage.docks.isOpen("chapters") else PlayerStage.isPhone && model.offers.panels.open == "chapters"
    val active = Otx.colors.played
    val corner = 20.dp * Otx.shapes.roundness
    val turn by animateFloatAsState(if (isOpen) 90f else 0f, Otx.motion.fastEffects(), label = "chevron")
    val title = model.chapters.getOrNull(model.currentChapter)?.title ?: model.video.chapters.title
    PlayerSurface(
        t("Chapters.Chapters"), { model.openChapters() },
        modifier.height(BAR_HEIGHT).padding(end = 7.dp).barGlass(isGlass).then(if (!isOpen) Modifier else Modifier.drawBehind {
            val line = 1.dp.toPx()
            val area = Size(size.width - line, 40.dp.toPx() - line)
            val start = Offset(line / 2, (size.height - area.height) / 2)
            val radius = CornerRadius(minOf(corner.toPx(), area.height / 2))
            drawRoundRect(active.copy(alpha = 0.18f), start, area, radius)
            drawRoundRect(active.copy(alpha = 0.6f), start, area, radius, Stroke(line))
        }),
    ) {
        val showsChevron = !fit.hidesChapterChevron
        if (fit.compactsChapter) Box(Modifier.width(BAR_HEIGHT), Alignment.Center) { FtIcon("player:chapters", null, Modifier.size(24.dp), if (isOpen) active else OnVideo) }
        else Row(Modifier.widthIn(max = 260.dp).padding(start = if (showsChevron) 12.dp else 10.dp, end = if (showsChevron) 9.dp else 10.dp), verticalAlignment = Alignment.CenterVertically) {
            val widest = if (!narrowsTitle) Dp.Unspecified else if (showsChevron) MIN_CHAPTER_TITLE_WIDTH_WITH_CHEVRON else MIN_CHAPTER_TITLE_WIDTH
            Text(title, Modifier.weight(1f, fill = false).widthIn(max = widest), OnVideo, style = Otx.type.caption.copy(fontWeight = FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (showsChevron) FtIcon("angle-right", null, Modifier.size(18.dp).graphicsLayer { rotationZ = turn }, OnVideo)
        }
    }
}

@Composable
private fun HighlightButton(isGlass: Boolean, showsLabel: Boolean, onClick: () -> Unit) {
    val label = t("Video.Player.SponsorBlock.SkipToHighlight")
    PlayerSurface(label, onClick, Modifier.height(BAR_HEIGHT).padding(end = 7.dp).barGlass(isGlass)) {
        Row(Modifier.padding(horizontal = 10.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
            FtIcon("shield-halved", null, Modifier.size(22.dp), OnVideo)
            if (showsLabel) Text(label, color = OnVideo, style = Otx.type.supporting.copy(fontSize = 13.sp), maxLines = 1)
        }
    }
}

@Serializable
internal data class QuickSpeed(val speed: Float, val name: String = "")

internal val DEFAULT_QUICK_SPEEDS = listOf(0.5f, 1f, 1.25f, 1.5f, 1.75f, 2f, 2.25f, 2.5f, 3f).map { QuickSpeed(it) }

/** The speeds of the setting, which holds them as JSON text. */
@Composable
internal fun rememberQuickSpeeds(): List<QuickSpeed> {
    val saved by rememberSetting("quickPlaybackSpeedBarOptions", "")
    return remember(saved) {
        runCatching { Core.json.decodeFromString<List<QuickSpeed>>(saved) }.getOrNull()?.filter { it.speed > 0 }?.ifEmpty { null } ?: DEFAULT_QUICK_SPEEDS
    }
}

/** Speeds to pick with one tap, after a button that keeps the current one for the channel. */
@Composable
internal fun QuickSpeedBar(model: PlayerModel, state: PlayerState, isGlass: Boolean, modifier: Modifier = Modifier) {
    val speeds = rememberQuickSpeeds()
    val actions = PlayerActions(model)
    val saved = model.channelSpeed?.toFloat()
    Row(
        modifier.height(BAR_HEIGHT).barGlass(isGlass, Glass.Speeds).padding(horizontal = if (isGlass) 6.dp else 2.dp).clip(Otx.shapes.full).horizontalScroll(rememberScrollState()),
        Arrangement.spacedBy(3.dp), Alignment.CenterVertically,
    ) {
        if (actions.canSaveSpeed) {
            val isSaved = saved != null && isSameSpeed(saved, state.speed)
            QuickButton(
                t(if (isSaved) "Delete" else "Video.Player.Set Default"), t(if (isSaved) "Settings.Channel Settings.Forget Value" else "Video.Save Channel Playback Speed"),
                icon = if (isSaved) "trash" else "floppy-disk",
            ) { actions.saveSpeedForChannel(saves = !isSaved); model.controls.touch() }
        }
        for (option in speeds) {
            val label = quickSpeedLabel(option)
            QuickButton(label, label, isPicked = isSameSpeed(option.speed, state.speed), isSaved = saved != null && isSameSpeed(option.speed, saved)) {
                model.pickSpeed(option.speed)
                model.controls.touch()
            }
        }
    }
}

private fun isSameSpeed(one: Float, other: Float) = abs(one - other) < 0.01f

/** @param isPicked for a speed, null for the other button */
@Composable
private fun QuickButton(text: String, label: String, icon: String? = null, isPicked: Boolean? = null, isSaved: Boolean = false, onClick: () -> Unit) =
    PlayerSurface(label, onClick, Modifier.height(BAR_HEIGHT), isOn = isPicked) { QuickChip(text, icon, isPicked == true, isSaved) }

/** @param isSaved whether the videos of the channel start with it */
@Composable
internal fun QuickChip(text: String, icon: String? = null, isPicked: Boolean = false, isSaved: Boolean = false) {
    val primary = Otx.colors.primary
    val color = OnVideo.copy(alpha = if (isPicked) 1f else 0.92f)
    Row(
        Modifier.height(26.dp).background(if (isPicked) primary.copy(alpha = 0.32f) else Color.Black.copy(alpha = 0.22f), Otx.shapes.full)
            .border(lineWidth(1.dp), if (isPicked) primary else Color.White.copy(alpha = 0.18f), Otx.shapes.full).padding(horizontal = 7.dp),
        Arrangement.spacedBy(4.dp), Alignment.CenterVertically,
    ) {
        if (icon != null) FtIcon(icon, null, Modifier.size(12.dp), color)
        Text(text, color = color, style = Otx.type.caption.copy(fontSize = 10.sp, fontWeight = FontWeight.SemiBold, textDecoration = if (isSaved) TextDecoration.Underline else null), maxLines = 1)
    }
}
