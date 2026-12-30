package org.opentubex.app.watch

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalMinimumInteractiveComponentSize
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.core.t
import org.opentubex.app.design.ControlFillScope
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.TooltipArea
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.pressSurface
import org.opentubex.app.items.LinkTarget
import org.opentubex.app.items.cards.clickableLink
import org.opentubex.app.player.stage.LocalDockHeader
import org.opentubex.app.shell.MenuEntry
import org.opentubex.app.shell.overlays.ShellOverlays

/** Where a panel shows, which decides what its header looks like. */
enum class PanelPlace {
    /** A sheet below the player of a phone. */
    Sheet,
    /** A card beside the video, or below it. */
    Card,
    /** Beside a video that fills the window, in a frame of the player that has a title. */
    Dock,
}

/** The part of a panel below its header. A card is only as high as what is in it, up to the height that the user gave it. */
@Composable
internal fun ColumnScope.panelBody(place: PanelPlace): Modifier = Modifier.fillMaxWidth().weight(1f, fill = place != PanelPlace.Card)

/** A dock beside a video on a phone in landscape, whose rows make do with less room. */
@Composable
internal fun isShortDock(place: PanelPlace): Boolean = place == PanelPlace.Dock && Otx.window.height <= 600.dp && Otx.window.width > Otx.window.height

/** The width of the thumbnails in the rows of a panel. */
internal fun panelThumbnailWidth(isShortDock: Boolean): Dp = if (isShortDock) 80.dp else 133.dp

/** Lets the header of a panel in a sheet drag that sheet. */
internal val LocalPanelDrag = compositionLocalOf<Modifier> { Modifier }

/** What a button in the header of a panel shows while it is active. Screen readers hear about it in any case. */
internal enum class ActiveLook {
    Fill,
    /** For what the button switches on and off. */
    Tint,
    None,
}

/** A button in the header of a panel. Those that do not fit move into a menu, the last ones first. */
@Immutable
internal class PanelAction(
    val icon: String,
    val label: String,
    val isActive: Boolean = false,
    val activeLook: ActiveLook = ActiveLook.Fill,
    /** Of its glyph while it is not active. */
    val tint: Color = Color.Unspecified,
    val isBusy: Boolean = false,
    val isEnabled: Boolean = true,
    /** Its glyph is as large as the title's. */
    val isSmall: Boolean = false,
    /** Shows its name beside a video that fills the window, where it fits. The icon of the title goes before it does. */
    val isNamed: Boolean = false,
    /** Opens at the button, at the one of the menu that the action moved into, or in docks, which clip it, below the end of the header. */
    val menu: @Composable (room: Dp) -> Unit = {},
    val onLongClick: (() -> Unit)? = null,
    val onClick: () -> Unit,
)

/**
 * The header of a panel. The icon goes first where it gets tight, and then the buttons.
 *
 * @param link what the title leads to
 * @param wraps puts the buttons of a sheet below the title
 */
@Composable
internal fun PanelHeader(
    title: String,
    icon: String?,
    place: PanelPlace,
    onClose: (() -> Unit)?,
    actions: List<PanelAction> = emptyList(),
    detail: String? = null,
    iconTint: Color = Otx.colors.text,
    closeLabel: String = t("Close"),
    link: LinkTarget? = null,
    isRoomy: Boolean = false,
    wraps: Boolean = false,
    titleStyle: TextStyle = if (place == PanelPlace.Dock) Otx.type.panelTitle.copy(fontSize = 18.sp) else Otx.type.panelTitle,
) {
    val isNarrow = place == PanelPlace.Dock && LocalDockHeader.current?.isSheet == false
    val isRoomyCard = isRoomy && place == PanelPlace.Card
    val button = if (isNarrow || isRoomyCard) 40.dp else Otx.window.touchTarget
    if (place == PanelPlace.Dock) {
        val slot = LocalDockHeader.current ?: return
        // It goes into the frame that the player has around its docks. Only a new lambda makes that frame draw a changed header.
        SideEffect {
            slot.content = {
                CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides button) {
                    HeaderRow(title, icon, place, isNarrow, button, onClose, actions, detail, iconTint, closeLabel, link, isRoomyCard, wraps, titleStyle)
                }
            }
        }
        return DisposableEffect(slot) { onDispose { slot.content = null } }
    }
    Column {
        CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides button) {
            HeaderRow(title, icon, place, isNarrow, button, onClose, actions, detail, iconTint, closeLabel, link, isRoomyCard, wraps, titleStyle)
        }
        if (!isRoomyCard) Spacer(Modifier.padding(horizontal = if (detail != null && place == PanelPlace.Card) 16.dp else 0.dp).fillMaxWidth().height(lineWidth()).background(Otx.colors.divider))
    }
}

@Composable
private fun HeaderRow(
    title: String,
    icon: String?,
    place: PanelPlace,
    isNarrow: Boolean,
    button: Dp,
    onClose: (() -> Unit)?,
    actions: List<PanelAction>,
    detail: String?,
    iconTint: Color,
    closeLabel: String,
    link: LinkTarget?,
    isRoomyCard: Boolean,
    wraps: Boolean,
    titleStyle: TextStyle,
) {
    val colors = Otx.colors
    val isDock = place == PanelPlace.Dock
    val style = if (place == PanelPlace.Card && (detail == null || isRoomyCard)) Otx.type.rowTitle.copy(fontWeight = FontWeight.Bold, letterSpacing = 0.sp) else titleStyle
    val drag = if (place == PanelPlace.Sheet) LocalPanelDrag.current else Modifier
    val size = if (isNarrow) 36.dp else button
    val iconSize = if (isNarrow) 20.dp else 24.dp
    val start = if (isRoomyCard) 26.dp else if (place == PanelPlace.Sheet) 20.dp else 16.dp
    // The count of the queue stands below its title in a card.
    val isTallCard = detail != null && place == PanelPlace.Card && !isRoomyCard
    val end = if (isRoomyCard || isTallCard) 16.dp else if (place == PanelPlace.Card) 8.dp else if (isDock) 4.dp else 12.dp
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val supporting = Otx.type.supporting
    val titleWidth = remember(title, detail, style, supporting, density) {
        with(density) { (measurer.measure(title, style, maxLines = 1).size.width + if (detail == null) 0 else measurer.measure(detail, if (isDock) supporting else style, maxLines = 1).size.width).toDp() }
    }
    BoxWithConstraints(Modifier.fillMaxWidth().then(drag)) {
        // What belongs to the title goes below it in a sheet.
        val isStacked = detail != null && place == PanelPlace.Sheet || isTallCard
        if (wraps && place == PanelPlace.Sheet) {
            Handle()
            return@BoxWithConstraints Row(Modifier.padding(start = start, end = end, top = 16.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Row(Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 4.dp).height(48.dp), verticalAlignment = Alignment.CenterVertically) {
                        if (icon != null) FtIcon(icon, null, Modifier.padding(end = 9.dp).size(22.dp), iconTint)
                        Text(title, Modifier.then(if (link == null) Modifier else Modifier.clip(Otx.shapes.small).clickableLink(link)).semantics { heading() }, maxLines = 1, overflow = TextOverflow.Ellipsis, style = style)
                    }
                    Row { for (action in actions) HeaderButton(action, size, iconSizeFor(20.sp), isDock) }
                }
                if (onClose != null) FtIconButton("xmark", closeLabel, onClose, size = size, iconSize = 16.dp)
            }
        }
        val width = maxWidth - start - end - if (onClose == null) 0.dp else if (place == PanelPlace.Sheet) button + 8.dp else button
        val room = width - minOf(titleWidth, 120.dp).coerceAtLeast(48.dp)
        // The first button stays beside the menu while that leaves the start of the title.
        val fits = maxOf((room / button).toInt(), minOf(2, ((width - 48.dp) / button).toInt()), 0)
        val shown = if (actions.size <= fits) actions else actions.take((fits - 1).coerceAtLeast(0))
        val hidden = actions.drop(shown.size)
        val free = room - button * (shown.size + if (hidden.isEmpty()) 0 else 1)
        val named = actions.firstOrNull { it.isNamed && isDock && hidden.isEmpty() }
        val spare = maxWidth - start - end - button * (shown.size + 1) - titleWidth - if (detail == null) 0.dp else 8.dp
        val nameWidth = if (named == null) 0.dp else with(density) { measurer.measure(named.label, NAME_STYLE, maxLines = 1).size.width.toDp() } + 6.dp
        val showsName = named != null && spare >= nameWidth
        val showsIcon = icon != null && place != PanelPlace.Card && (named == null || spare >= nameWidth + 32.dp) && (actions.isEmpty() || free >= 32.dp && maxWidth - start - end - button * (shown.size + 1) >= titleWidth + 32.dp)
        if (place == PanelPlace.Sheet) Handle()
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = if (isRoomyCard) 77.dp else if (isTallCard) 76.dp else if (place == PanelPlace.Card) 46.dp else if (isDock) 52.dp else 64.dp)
                .padding(
                    start = start, end = end, top = if (place == PanelPlace.Sheet) 16.dp else if (isDock || isRoomyCard || isTallCard) 0.dp else 4.dp,
                    bottom = if (place == PanelPlace.Sheet) 8.dp else 0.dp,
                ),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (showsIcon && !isStacked) FtIcon(icon, null, Modifier.padding(end = 9.dp).size(22.dp), iconTint)
            val name = Modifier.weight(1f)
                .then(if (link == null) Modifier else Modifier.clip(Otx.shapes.small).clickableLink(link))
            if (isStacked) Column(name) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (showsIcon) FtIcon(icon, null, Modifier.padding(end = 9.dp).size(22.dp), iconTint)
                    TooltipArea(title.takeIf { link != null }) {
                        Text(title, Modifier.semantics { heading() }, maxLines = 1, overflow = TextOverflow.Ellipsis, style = style)
                    }
                }
                Text(detail.orEmpty(), color = colors.textSecondary, maxLines = 1, style = Otx.type.supporting.copy(fontSize = 13.sp))
            }
            else Row(name, Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                TooltipArea(title.takeIf { link != null }, Modifier.weight(1f, fill = false)) {
                    Text(title, Modifier.semantics { heading() }, maxLines = 1, overflow = TextOverflow.Ellipsis, style = style)
                }
                if (detail != null) Text(detail, color = colors.textTertiary, maxLines = 1, style = Otx.type.supporting)
            }
            for (action in shown) Box(if (isStacked) Modifier.padding(start = 8.dp) else Modifier) {
                if (showsName && action === named) NamedButton(action) else HeaderButton(action, size, if (isTallCard) 20.dp else iconSize, isDock)
                if (!isDock) action.menu(Dp.Infinity)
            }
            if (hidden.isNotEmpty()) Box {
                FtIconButton("ellipsis-vertical", t("More"), {
                    ShellOverlays.menu(t("More"), hidden.map { MenuEntry(it.label, it.icon, enabled = it.isEnabled, checked = if (it.isActive) true else null, onSelect = it.onClick) })
                }, size = size, iconSize = iconSize)
                if (!isDock) for (action in hidden) action.menu(Dp.Infinity)
            }
            if (onClose != null) FtIconButton("xmark", closeLabel, onClose, if (place == PanelPlace.Sheet) Modifier.padding(start = 8.dp) else Modifier, size = size, iconSize = if (place == PanelPlace.Sheet) 16.dp else if (actions.any(PanelAction::isSmall)) 21.6.dp else iconSize)
        }
        if (isDock) Box(Modifier.align(Alignment.BottomEnd).padding(end = 8.dp)) { for (action in actions) action.menu(this@BoxWithConstraints.maxWidth - 16.dp) }
    }
}

@Composable
internal fun HeaderButton(action: PanelAction, size: Dp, iconSize: Dp, isDock: Boolean = false) = FtIconButton(
    action.icon, action.label, action.onClick,
    when (action.activeLook) {
        ActiveLook.Fill -> Modifier.activeFill(action.isActive, size, isDock)
        ActiveLook.Tint -> Modifier.semantics { selected = action.isActive }
        ActiveLook.None -> if (action.isActive) Modifier.semantics { selected = true } else Modifier
    },
    size = size, iconSize = if (action.isSmall) 21.6.dp else iconSize, enabled = action.isEnabled, spins = action.isBusy,
    tint = if (!action.isActive || action.activeLook == ActiveLook.None || isDock && action.activeLook == ActiveLook.Fill) action.tint else if (action.activeLook == ActiveLook.Tint) Otx.colors.accent else Otx.colors.onSelected,
    onLongClick = action.onLongClick,
)

private val NAME_STYLE = TextStyle(fontSize = 13.sp)

@Composable
private fun NamedButton(action: PanelAction) = Row(
    Modifier.heightIn(min = 36.dp).rowButton(action.onClick, Otx.shapes.small).padding(6.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically,
) {
    FtIcon(action.icon, null, Modifier.size(iconSizeFor(13.sp)), Otx.colors.text)
    Text(action.label, color = Otx.colors.text, maxLines = 1, style = Otx.type.supporting.merge(NAME_STYLE))
}

@Composable
private fun BoxScope.Handle() = Box(
    Modifier.align(Alignment.TopCenter).offset(y = 5.dp).size(32.dp, 4.dp).clip(RoundedCornerShape(2.dp)).background(Otx.colors.textSecondary.copy(alpha = 0.5f)),
)

/** The outer corners of rows that belong together, before the roundness setting. */
internal val SEGMENT_CORNER = 20.dp

/**
 * Rows that belong together have large outer corners and tight inner ones.
 *
 * @param reachesEnd false for the part of a row that has buttons after it
 */
@Composable
internal fun segmentShape(isFirst: Boolean, isLast: Boolean, reachesEnd: Boolean = true): Shape {
    val outer = SEGMENT_CORNER * Otx.shapes.roundness
    val inner = 4.dp * Otx.shapes.roundness
    val top = if (isFirst) outer else inner
    val bottom = if (isLast) outer else inner
    return RoundedCornerShape(top, if (reachesEnd) top else inner, if (reachesEnd) bottom else inner, bottom)
}

/**
 * The surface of such a row, which is tinted while its part of the video plays.
 *
 * @param clips false for a row with a card in it that comes forward for a remote
 */
@Composable
internal fun Modifier.segment(isFirst: Boolean, isLast: Boolean, isCurrent: Boolean = false, clips: Boolean = true): Modifier {
    val colors = Otx.colors
    val shape = segmentShape(isFirst, isLast)
    return this
        .fillMaxWidth()
        .then(if (clips) Modifier.clip(shape) else Modifier)
        .background(if (isCurrent) colors.primary.copy(alpha = 0.24f) else colors.text.copy(alpha = 0.06f), shape)
        .semantics { selected = isCurrent }
}

/**
 * Makes a part of a row a button, with the plain layer of the text color that rows show.
 *
 * @param shape what it is clipped to, which its focus ring then follows
 * @param onMenu for one that is a link
 */
@Composable
internal fun Modifier.rowButton(onClick: () -> Unit, shape: Shape, label: String? = null, role: Role = Role.Button, onMenu: (() -> Unit)? = null): Modifier {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val style = PressStyle(Color.Transparent, colors.text.copy(alpha = 0.08f), colors.text.copy(alpha = 0.12f), focus = colors.primary, focusContrast = colors.focusContrast, ring = shape)
    val surface = pressSurface(interactions, style)
    return if (onMenu != null) surface.clickableLink(interactions, onMenu, onClick = onClick) else surface.clickable(interactions, indication = null, onClickLabel = label, role = role, onClick = onClick)
}

internal val SYNC_BUTTON_MIN_HEIGHT = 40.dp

/** Below the button, and also kept above it at the end of the list. */
internal val SYNC_BUTTON_INSET = 12.dp

/** Floats over a list that no longer follows the video, and lets it follow again. The list ends with [PlaybackFollow.syncSpace]. */
@Composable
internal fun BoxScope.SyncButton(follow: PlaybackFollow, isShown: Boolean = !follow.isFollowing, label: String = t("Chapters.Sync to Video Time"), icon: String = "clock") {
    AnimatedVisibility(
        isShown, Modifier.align(Alignment.BottomCenter).padding(bottom = SYNC_BUTTON_INSET),
        enter = fadeIn(Otx.motion.defaultEffects()) + slideInVertically(Otx.motion.defaultSpatial()) { it / 2 },
        exit = fadeOut(Otx.motion.fastEffects()) + slideOutVertically(Otx.motion.defaultEffects()) { it / 2 },
    ) {
        ControlFillScope {
            val interactions = remember { MutableInteractionSource() }
            val colors = Otx.colors
            val density = LocalDensity.current
            val radius = 24.dp * Otx.shapes.roundness
            val style = PressStyle(
                colors.primary, PressStyle.stateLayer(colors.primary, colors.onPrimary, 0.08f), PressStyle.stateLayer(colors.primary, colors.onPrimary, 0.12f),
                radius = radius, pressedRadius = 12.dp * Otx.shapes.roundness, focus = colors.text, focusContrast = colors.focusContrast,
            )
            Row(
                Modifier
                    .onSizeChanged { follow.syncButtonHeight = with(density) { it.height.toDp() } }
                    .shadow(6.dp, RoundedCornerShape(radius))
                    .heightIn(min = SYNC_BUTTON_MIN_HEIGHT)
                    .pressSurface(interactions, style)
                    .clickable(interactions, indication = null, role = Role.Button) { follow.isFollowing = true }
                    .padding(horizontal = 16.dp),
                Arrangement.spacedBy(8.dp),
                Alignment.CenterVertically,
            ) {
                FtIcon(icon, null, Modifier.size(18.dp), colors.onPrimary)
                Text(label, color = colors.onPrimary, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.label)
            }
        }
    }
}

