package org.opentubex.app.watch

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.fadeIn
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.serialization.json.put
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonColor
import org.opentubex.app.design.ButtonSize
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtButtonIcon
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtSpinningIcon
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.LoaderSize
import org.opentubex.app.design.Otx
import org.opentubex.app.design.OtxPolygons
import org.opentubex.app.design.PolygonShape
import org.opentubex.app.design.SelectionContainer
import org.opentubex.app.design.ShimmerHost
import org.opentubex.app.design.Tone
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.shimmer
import org.opentubex.app.items.ItemIcon
import org.opentubex.app.items.cards.ItemImage
import org.opentubex.app.player.WatchHandle
import org.opentubex.app.player.WatchPlayer
import org.opentubex.app.player.stage.PlayerStage
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.PlayerSlot

/** Loading a video usually takes less, and then a spinner would only flash. */
private const val SPINNER_AFTER_MS = 4200L
private const val SPINNER_AFTER_STILL_MS = 400L

/**
 * The video, or what takes its place: a shimmer while it loads, why it cannot
 * play, or when it starts.
 *
 * @param showsNotice false for a page that shows the [PlayerNotice] itself, over more than the player
 * @param noticeMargin what an error leaves free at both sides, by default as much as above it
 */
@Composable
internal fun PlayerArea(
    ui: WatchUi, handle: WatchHandle, modifier: Modifier = Modifier, isPreview: Boolean = false, glows: Boolean = true, showsNotice: Boolean = true, noticeMargin: Dp? = null,
) {
    // The picture is on its way between here and the mini player, and leaves nothing behind.
    if (isPreview && PlayerSlot.pageAhead != null) return Box(modifier.onGloballyPositioned { PlayerStage.mini.pageBounds = it.boundsInWindow() })
    val isAway = handle.model.isCurrent && PlayerStage.mini.isMoving
    Box(if (isAway) modifier else modifier.background(Color.Black)) { PlayerContent(ui, handle, isPreview, glows, showsNotice, noticeMargin) }
}

@Composable
private fun BoxScope.PlayerContent(ui: WatchUi, handle: WatchHandle, isPreview: Boolean, glows: Boolean, showsNotice: Boolean, noticeMargin: Dp?) {
    val state = ui.state
    // Swiping back shows this page while the video of the next one still plays.
    if (isPreview) return ItemImage(ui.video?.thumbnail, Modifier.fillMaxSize())
    val hasError = state?.error != null
    val waitsForStart = state?.upcoming != null && !state.upcoming.hasTrailer
    val isCovered = ui.openError != null || state == null || state.loading || hasError || waitsForStart || state.streamsPending != null
    // It stays below what covers it, as leaving would dock the video or stop it.
    WatchPlayer(handle, Modifier.fillMaxSize(), glows = glows, isCovered = isCovered)
    when {
        ui.openError != null -> Box(Modifier.fillMaxSize().background(Color.Black))
        state == null || state.loading -> Placeholder(isExplained = state?.connection != null)
        hasError -> ErrorBackdrop(ui.video?.thumbnail)
        waitsForStart -> {
            ItemImage(ui.video?.thumbnail, Modifier.fillMaxSize())
            UpcomingNotice(ui, state.upcoming, Modifier.align(if (Otx.window.width <= 600.dp) Alignment.BottomCenter else Alignment.BottomStart).padding(if (Otx.window.width <= 600.dp) 8.dp else 12.dp))
        }
        state.streamsPending != null -> StreamPlaceholder(ui, state.streamsPending)
    }
    val edge = if (Otx.window.width <= 680.dp) 12.dp else 24.dp
    if (showsNotice) PlayerNotice(ui, PaddingValues(noticeMargin ?: edge, edge), Modifier.fillMaxSize())
}

/**
 * Why the video does not play or load, and what could help.
 *
 * @param errorMargin what an error leaves free around it
 * @param isWide an error is as wide as it can be, also with a short text
 */
@Composable
internal fun PlayerNotice(ui: WatchUi, errorMargin: PaddingValues, modifier: Modifier, isWide: Boolean = false) {
    val state = ui.state
    val openError = ui.openError
    when {
        openError != null -> ErrorCard(WatchError(openError), modifier.padding(errorMargin), isWide) {}
        state == null -> {}
        state.loading -> state.connection?.let { ConnectionNotice(ui, it, modifier) }
        state.error != null -> ErrorCard(state.error, modifier.padding(errorMargin), isWide) { id -> ui.run("watch.retry") { put("id", id) } }
    }
}

/** @param isExplained whether a notice says what the page waits for */
@Composable
private fun BoxScope.Placeholder(isExplained: Boolean) {
    ShimmerHost { Box(Modifier.fillMaxSize().shimmer(RectangleShape)) }
    if (isExplained) return
    var isSlow by remember { mutableStateOf(false) }
    val patience = if (Otx.reducedMotion) SPINNER_AFTER_STILL_MS else SPINNER_AFTER_MS
    LaunchedEffect(Unit) { delay(patience); isSlow = true }
    AnimatedVisibility(isSlow, Modifier.align(Alignment.Center), enter = fadeIn(Otx.motion.defaultEffects())) { FtLoader(LoaderSize.Default) }
}

/** The streams are still on their way, while the page below can be used already. */
@Composable
private fun BoxScope.StreamPlaceholder(ui: WatchUi, message: String) {
    ItemImage(ui.video?.thumbnail, Modifier.fillMaxSize())
    Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.45f)))
    val notice = Modifier.align(Alignment.Center).padding(horizontal = 20.dp).clip(Otx.shapes.largeIncreased).background(Color.Black.copy(alpha = 0.9f)).padding(horizontal = 20.dp, vertical = 10.dp).semantics { liveRegion = LiveRegionMode.Polite }
    // A Short is narrow in a low window.
    if (ui.state?.shorts != null && Otx.window.isLowLandscape) Column(notice, Arrangement.spacedBy(10.dp), Alignment.CenterHorizontally) { StreamNotice(message, TextAlign.Center) }
    else Row(notice, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) { StreamNotice(message) }
}

@Composable
private fun StreamNotice(message: String, align: TextAlign = TextAlign.Start) {
    FtLoader(LoaderSize.Inline)
    Text(message, color = Color.White, textAlign = align, style = Otx.type.label)
}

/** The page's server does not answer. The app goes on trying. */
@Composable
private fun ConnectionNotice(ui: WatchUi, connection: ConnectionWait, modifier: Modifier) = BoxWithConstraints(modifier, Alignment.Center) {
    // The skeleton of a Short is as dark as its player.
    val card = if (ui.state?.shorts == null) Modifier else Modifier.padding(horizontal = 12.dp).clip(Otx.shapes.extraLarge).background(Otx.colors.card)
    FtStatusMessage(
        t("Video.Server Unreachable"), card.semantics { liveRegion = LiveRegionMode.Polite }, "server", t("Video.Retrying Automatically"),
        // Low players, such as the one above the page on phones, have no room for a column.
        beside = maxHeight < 300.dp,
    ) {
        FtButton({ if (!connection.retrying) ui.run("watch.retryConnection") }, variant = ButtonVariant.Filled, tone = Tone.Primary) {
            if (connection.retrying) FtSpinningIcon("arrows-rotate", null, Modifier.size(20.dp)) else FtButtonIcon("arrows-rotate")
            Text(t("Video.Retry Now"))
        }
    }
}

/** Scrolls only what does not fit, as the content would otherwise take the swipes that lead to another Short. */
@Composable
internal fun Modifier.scrollsOverflow(state: ScrollState = rememberScrollState()): Modifier {
    return verticalScroll(state, enabled = state.canScrollForward || state.canScrollBackward)
}

@Composable
private fun ErrorBackdrop(thumbnail: String?) {
    Box(Modifier.fillMaxSize().background(Color.Black))
    if (thumbnail != null) ItemImage(thumbnail, Modifier.fillMaxSize().graphicsLayer { scaleX = 1.15f; scaleY = 1.15f }.blur(20.dp))
    Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.5f)))
}

/**
 * Why the video does not play, and what could help. It is dark in every theme,
 * like the player. A long text moves the whole card, which the lower edge then
 * cuts off, so that it is plain that there is more. Only the card takes touches,
 * as [modifier] can cover other parts of the page.
 */
@Composable
private fun ErrorCard(error: WatchError, modifier: Modifier, isWide: Boolean, onAction: (String) -> Unit) {
    val appear = remember(error.message) { Animatable(0f) }
    LaunchedEffect(appear) { appear.animateTo(1f, Otx.motion.defaultSpatial()) }
    val focus = remember { FocusRequester() }
    if (LocalShellLayout.current.isTv && error.actions.isNotEmpty()) LaunchedEffect(error) { focus.requestFocus() }
    val scroll = rememberScrollState()
    BoxWithConstraints(modifier) {
        val isLow = maxHeight < 300.dp
        val isNarrow = maxWidth < if (isLow) 400.dp else 320.dp
        val showsPicture = maxWidth >= 280.dp
        val icon = if (isLow) (if (isNarrow) 44.dp else 56.dp) else if (isNarrow) 72.dp else 88.dp
        val shape = if (isLow) Otx.shapes.largeIncreased else Otx.shapes.extraLarge
        val card = Modifier
            .graphicsLayer {
                alpha = appear.value.coerceIn(0f, 1f)
                val scale = 0.9f + 0.1f * appear.value
                scaleX = scale
                scaleY = scale
            }
            .widthIn(max = 520.dp)
            .then(if (isWide) Modifier.fillMaxWidth() else Modifier)
            .clip(shape)
            .background(Brush.verticalGradient(listOf(Color(0xE6242424), Color(0xD9141414))))
            .border(1.dp, Color.White.copy(alpha = 0.06f), shape)
        val picture = @Composable { CookieIcon(error, icon) { appear.value } }
        val text = @Composable { center: Boolean, modifier: Modifier ->
            Column(modifier, Arrangement.spacedBy(if (center) 12.dp else 8.dp), if (center) Alignment.CenterHorizontally else Alignment.Start) {
                val align = if (center) TextAlign.Center else TextAlign.Start
                SelectionContainer {
                    Column(verticalArrangement = Arrangement.spacedBy(if (center) 12.dp else 8.dp), horizontalAlignment = if (center) Alignment.CenterHorizontally else Alignment.Start) {
                        Text(error.message, color = Color.White, textAlign = align, style = (if (center && !isNarrow) Otx.type.statusTitle.copy(lineHeight = 26.sp) else Otx.type.body.copy(lineHeight = 22.sp)).copy(fontWeight = FontWeight.Medium))
                        error.hint?.let { Text(it, color = Color.White.copy(alpha = 0.72f), textAlign = align, style = Otx.type.supporting) }
                    }
                }
                if (error.actions.isNotEmpty()) FlowRow(Modifier.padding(top = if (center) 4.dp else 0.dp), horizontalArrangement = Arrangement.spacedBy(8.dp, if (center) Alignment.CenterHorizontally else Alignment.Start), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    error.actions.forEachIndexed { index, action ->
                        FtButton(
                            action.label, { onAction(action.id) }, if (index == 0) Modifier.focusRequester(focus) else Modifier, variant = ButtonVariant.Filled, icon = action.icon, size = ButtonSize.Small,
                            color = if (index == 0) ButtonColor(Color.White, Color(0xFF1A1A1A)) else ButtonColor(Color.White.copy(alpha = 0.14f), Color.White),
                        )
                    }
                }
            }
        }
        Box(Modifier.align(Alignment.Center).ftScrollbar(scroll).scrollsOverflow(scroll)) {
            if (isLow) Row(card.padding(16.dp), Arrangement.spacedBy(if (isNarrow) 12.dp else 16.dp), Alignment.CenterVertically) {
                if (showsPicture) picture()
                text(false, Modifier.weight(1f, fill = false))
            }
            else Column(
                if (isNarrow) card.padding(start = 16.dp, top = 24.dp, end = 16.dp, bottom = 20.dp) else card.padding(start = 28.dp, top = 28.dp, end = 28.dp, bottom = 24.dp),
                Arrangement.spacedBy(if (isNarrow) 12.dp else 16.dp), Alignment.CenterHorizontally,
            ) {
                picture()
                text(true, Modifier)
            }
        }
    }
}

@Composable
private fun CookieIcon(error: WatchError, size: Dp, progress: () -> Float) = Box(
    Modifier
        .graphicsLayer {
            val scale = 0.4f + 0.6f * progress()
            scaleX = scale
            scaleY = scale
            rotationZ = -60f * (1f - progress())
        }
        .size(size)
        .clip(PolygonShape(OtxPolygons.cookie9))
        .background(if (error.customIcon) Otx.colors.primary else Color(0xFF93000A)),
    Alignment.Center,
) { ItemIcon(error.icon, null, Modifier.size(size * 0.5f), if (error.customIcon) Otx.colors.onPrimary else Color(0xFFFFDAD6)) }

/** When the video starts, with a reminder for it. */
@Composable
internal fun UpcomingNotice(ui: WatchUi, upcoming: Upcoming, modifier: Modifier = Modifier) = NoticeBar("satellite-dish", upcoming.startsIn ?: upcoming.message.orEmpty(), upcoming.startsAt, modifier) {
    val reminder = upcoming.reminder ?: return@NoticeBar
    FtButton(
        reminder.label, { ui.run("watch.toggleReminder") }, icon = "calendar-days", enabled = !reminder.loading, selected = reminder.active,
        variant = if (reminder.active) ButtonVariant.Outlined else ButtonVariant.Filled,
        color = if (reminder.active) ButtonColor(Color.Transparent, Color.White) else ButtonColor(Color.White, Color(0xFF1A1A1A)),
    )
}

/** YouTube sends the trailer in place of a video that has to be paid for. */
@Composable
internal fun PaidTrailerNotice(message: String, modifier: Modifier = Modifier) = NoticeBar("film", t("Video.PaidContentTrailer"), message, modifier)

@Composable
private fun NoticeBar(icon: String, title: String, detail: String?, modifier: Modifier, action: @Composable () -> Unit = {}) {
    val isNarrow = Otx.window.width <= 600.dp
    val frame = modifier.clip(Otx.shapes.small).background(Color.Black.copy(alpha = 0.8f)).heightIn(min = 60.dp)
    val text = @Composable { place: Modifier ->
        Column(place) {
            Text(title, color = Color.White, style = Otx.type.body)
            if (detail != null) Text(detail, color = Color.White, overflow = TextOverflow.Ellipsis, style = Otx.type.supporting.copy(fontWeight = FontWeight.Bold))
        }
    }
    if (isNarrow) Column(frame.fillMaxWidth().padding(12.dp), Arrangement.spacedBy(10.dp)) { text(Modifier); action() }
    else Row(frame.padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
        FtIcon(icon, null, Modifier.size(25.dp), Color.White)
        text(Modifier.weight(1f, fill = false))
        action()
    }
}
