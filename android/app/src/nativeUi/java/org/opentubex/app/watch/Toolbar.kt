package org.opentubex.app.watch

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonSize
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtButtonIcon
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.Otx
import org.opentubex.app.design.ShimmerHost
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.segmentWidths
import org.opentubex.app.design.shimmer
import org.opentubex.app.items.ItemIcon
import org.opentubex.app.items.registryName
import org.opentubex.app.shell.MenuEntry
import org.opentubex.app.shell.overlays.ShellOverlays

/** Which actions leave a toolbar that is too narrow first, as in WatchVideoInfo.vue. */
private val OVERFLOW_ORDER = listOf("saveThumbnail", "cast", "channelSettings", "saveProgress", "formats", "sponsorBlock", "transcript", "liveChat", "quickBookmark")
/** The order of the wide toolbar, whose second part stands apart. */
private val FIRST_GROUP = listOf("cast", "addToPlaylist", "quickBookmark", "saveProgress", "channelSettings", "sponsorBlock", "liveChat", "transcript", "saveThumbnail")
private val SECOND_GROUP = listOf("formats", "share")
/** The actions that are always in the More menu. */
private val MENU_ACTIONS = setOf("openOnDevice", "customizeLayout")
/** Those that phones show as buttons, with short labels. All others are in the More menu. */
private val PHONE_ACTIONS = listOf("addToPlaylist" to "User Playlists.Save", "share" to "Downloads.Share", "download" to "Downloads.Download")
/** What a full-window player shows by itself, or has no use for. */
private val PAGE_ACTIONS = setOf("sponsorBlock", "liveChat", "transcript", "share", "addToPlaylist", "quickBookmark", "customizeLayout")

@Immutable
private class Tool(val action: WatchAction, val isSaved: Boolean, val run: () -> Unit)

private fun tools(ui: WatchUi, video: Video, state: WatchState): Map<String, Tool> = state.actions.associate { action ->
    action.id to Tool(action, isSaved = action.id == "quickBookmark" && state.quickBookmark?.saved == true) { runTool(ui, video, state, action.id) }
}

/** The buttons in a line across the card, each with its label below. */
@Composable
internal fun PhoneToolbar(ui: WatchUi, video: Video, state: WatchState?) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Spacer(Modifier.fillMaxWidth().height(lineWidth()).background(Otx.colors.divider))
        if (state == null) return@Column ShimmerHost { Box(Modifier.fillMaxWidth().height(56.dp).padding(vertical = 8.dp).shimmer()) }
        val tools = tools(ui, video, state)
        val likes = state.likes
        val buttons = buildList<@Composable (showsLabels: Boolean, place: Modifier) -> Unit> {
            if (likes != null) {
                add { labels, place -> RateButton(ui, "LIKE", likes, labels, place) }
                if (likes.canRate || likes.dislikes != null) add { labels, place -> RateButton(ui, "DISLIKE", likes, labels, place) }
            }
            for ((id, label) in PHONE_ACTIONS) tools[id]?.let { tool -> add { labels, place -> LabeledTool(tool.action.icon, t(label), tool.action.label, labels, tool.action.active, place, onClick = tool.run) } }
            val others = tools.filterKeys { id -> PHONE_ACTIONS.none { it.first == id } }.values.toList()
            if (others.isNotEmpty()) add { labels, place -> LabeledTool("ellipsis", t("More"), t("Video.More Options"), labels, false, place) { showMore(ui, others) } }
        }
        val texts = listOfNotNull(
            likes?.let { it.likes ?: t("YouTube Account.Like") }, likes?.takeIf { it.canRate || it.dislikes != null }?.let { it.dislikes ?: t("YouTube Account.Dislike") },
        ) + PHONE_ACTIONS.filter { it.first in tools }.map { t(it.second) } + t("More")
        val measurer = rememberTextMeasurer()
        val style = Otx.type.caption.copy(fontWeight = FontWeight.Medium)
        val density = LocalDensity.current
        val needed = remember(texts, style, density) {
            val padding = with(density) { 8.dp.roundToPx() }
            texts.map { measurer.measure(it, style, maxLines = 1).size.width + padding }
        }
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            // A long label widens its button. Where they do not all fit, only the icons show.
            val shown = needed.take(buttons.size)
            val showsLabels = shown.sum() <= constraints.maxWidth
            val widths = if (showsLabels) segmentWidths(shown, constraints.maxWidth) else shown.map { 1 }
            Row(Modifier.fillMaxWidth()) { buttons.forEachIndexed { index, button -> button(showsLabels, Modifier.weight(widths[index].toFloat())) } }
        }
    }
}

@Composable
private fun RateButton(ui: WatchUi, rating: String, likes: Likes, showsLabels: Boolean, place: Modifier) {
    if (likes.pending) return Box(place.height(56.dp), Alignment.Center) { ShimmerHost { Box(Modifier.size(40.dp, 32.dp).shimmer()) } }
    val isOn = likes.rating == rating
    val name = t(if (rating == "LIKE") "YouTube Account.Like" else "YouTube Account.Dislike")
    val count = if (rating == "LIKE") likes.likes else likes.dislikes
    LabeledTool(
        likeIcon(rating, isOn), count ?: name, listOfNotNull(name, count).joinToString(" "), showsLabels, isActive = false, place, keepsLabel = count != null,
        tint = if (isOn) Otx.colors.primary else Color.Unspecified, isOn = if (likes.canRate) isOn else null, onClick = if (likes.canRate) ({ ui.rate(rating) }) else null,
    )
}

/** @param keepsLabel shows the label beside the icon where there is no room below it */
@Composable
private fun LabeledTool(
    icon: String?,
    label: String,
    description: String,
    showsLabel: Boolean,
    isActive: Boolean,
    place: Modifier,
    keepsLabel: Boolean = false,
    tint: Color = Color.Unspecified,
    isOn: Boolean? = null,
    onClick: (() -> Unit)?,
) {
    val color = if (tint != Color.Unspecified) tint else if (isActive) Otx.colors.accent else Otx.colors.text
    val content = @Composable {
        if (icon != null) ItemIcon(icon, null, Modifier.size(24.dp), color)
        if (showsLabel || keepsLabel) Text(label, color = color, maxLines = 1, textAlign = TextAlign.Center, style = Otx.type.caption.copy(fontWeight = FontWeight.Medium))
    }
    val button = place
        .clip(Otx.shapes.medium)
        .then(if (onClick == null) Modifier else Modifier.rowButton(onClick, shape = Otx.shapes.medium))
        .semantics {
            contentDescription = description
            if (isOn != null) toggleableState = ToggleableState(isOn)
        }
        .heightIn(min = if (showsLabel) 56.dp else 48.dp)
        .padding(vertical = 6.dp)
    if (showsLabel) Column(button, Arrangement.spacedBy(3.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) { content() }
    else Row(button, Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) { content() }
}

private fun showMore(ui: WatchUi, tools: List<Tool>) = ShellOverlays.menu(t("Video.More Options"), tools.map { tool ->
    val action = tool.action
    MenuEntry(
        action.label, action.icon?.let(::registryName), checked = if (action.active) true else null,
        submenu = action.submenu?.map { choice -> MenuEntry(choice.label, choice.icon?.let(::registryName)) { ui.action(action.id, choice.id) } }, onSelect = tool.run,
    )
})

/**
 * The channel with the toolbar beside it, or below it where both do not fit.
 * Where the buttons do not even fit a line of their own, the least important
 * ones move into a menu.
 *
 * @param atEnd puts the toolbar at the end of its own line, close to the channel, as on pages of other sites
 */
@Composable
internal fun WideToolbar(ui: WatchUi, video: Video, state: WatchState?, hidesPanels: Boolean, atEnd: Boolean = false, channel: (@Composable () -> Unit)?) {
    if (state == null) return channel?.invoke() ?: Unit
    val tools = tools(ui, video, state).filterKeys { !hidesPanels || it !in PAGE_ACTIONS }
    val button = Otx.window.touchTarget
    val download = tools["download"]
    val divider = if (hasDivider(tools)) 13.dp else 0.dp
    val downloadWidth = if (download == null) 0.dp else downloadWidth(download.action.label) + 6.dp
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        // Those that are always in the menu take the room of its button.
        val inMenu = tools.keys.intersect(MENU_ACTIONS)
        val size = tools.size - (inMenu.size - 1).coerceAtLeast(0)
        val count = size - if (download == null) 0 else 1
        val natural = (button + 2.dp) * count - 2.dp + downloadWidth + divider + 10.dp
        val fitsBeside = natural + 250.dp <= maxWidth
        val fits = natural <= maxWidth
        val room = ((maxWidth - 8.dp - divider) / 46.dp).toInt()
        val excess = if (fits || size <= room) 0 else size - room + if (inMenu.isEmpty()) 1 else 0
        val hidden = OVERFLOW_ORDER.filter(tools::containsKey).take(excess).toSet() + inMenu
        val bar = @Composable { modifier: Modifier -> ToolbarBar(ui, tools, hidden, isEven = !fits, modifier) }
        if (fitsBeside) {
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) { channel?.invoke() }
                if (tools.isNotEmpty()) bar(Modifier)
            }
        } else {
            Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(if (atEnd) 4.dp else 10.dp), if (atEnd) Alignment.End else Alignment.Start) {
                if (channel != null) Box(Modifier.fillMaxWidth().padding(vertical = if (LocalPageCards.current == PageCards.Flat) 6.dp else 0.dp)) { channel() }
                if (tools.isNotEmpty()) bar(if (fits) Modifier else Modifier.fillMaxWidth())
            }
        }
    }
}

@Composable
private fun ToolbarBar(ui: WatchUi, tools: Map<String, Tool>, hidden: Set<String>, isEven: Boolean, modifier: Modifier) = Row(
    modifier.clip(Otx.shapes.large).background(Otx.colors.cardInset).padding(5.dp),
    Arrangement.spacedBy(2.dp),
    Alignment.CenterVertically,
) {
    val place = if (isEven) Modifier.weight(1f) else Modifier
    for (id in FIRST_GROUP) if (id !in hidden) tools[id]?.let { ToolButton(it, place) }
    if (hasDivider(tools - hidden) || hidden.isNotEmpty() && FIRST_GROUP.any { it in tools && it !in hidden }) Spacer(Modifier.padding(horizontal = 5.dp).size(1.dp, 22.dp).background(Otx.colors.token("scrollbar-color", Otx.colors.divider)))
    for (id in SECOND_GROUP) if (id !in hidden) tools[id]?.let { ToolButton(it, place) }
    if (hidden.isNotEmpty()) Box(place, Alignment.Center) { FtIconButton("ellipsis", t("Video.More Options"), { showMore(ui, tools.filterKeys { it in hidden }.values.toList()) }, size = Otx.window.touchTarget) }
    val download = tools["download"] ?: return@Row
    if (isEven) FtButton(download.run, place, size = DOWNLOAD_SIZE, square = true) { FtIcon("download", download.action.label, Modifier.size(24.dp)) }
    else FtButton(download.run, Modifier.padding(start = 4.dp), size = DOWNLOAD_SIZE, square = true) {
        FtButtonIcon("download")
        Text(download.action.label, maxLines = 1)
    }
}

/** With the least padding, as in the current app. */
private val DOWNLOAD_SIZE = ButtonSize.ExtraSmall

/** The width of the button with its label, which [ToolbarBar] leaves out where it does not fit. */
@Composable
private fun downloadWidth(label: String): Dp {
    val style = Otx.type.label.copy(fontWeight = FontWeight.Medium)
    val measurer = rememberTextMeasurer()
    val text = with(LocalDensity.current) { measurer.measure(label, style, maxLines = 1).size.width.toDp() }
    return text + iconSizeFor(style.fontSize) + 34.dp
}

/** The second part has at least the button for downloads or a menu wherever it has no others. */
private fun hasDivider(tools: Map<String, Tool>) = FIRST_GROUP.any(tools::containsKey) && tools.keys.any { it !in FIRST_GROUP }

@Composable
private fun ToolButton(tool: Tool, modifier: Modifier) = Box(modifier, Alignment.Center) {
    val action = tool.action
    val tint = if (tool.isSaved) Otx.colors.favorite else if (action.active) Otx.colors.accent else Color.Unspecified
    FtIconButton(registryName(action.icon ?: "circle-info"), action.label, tool.run, size = Otx.window.touchTarget, tint = tint)
    if (action.active) Box(Modifier.align(Alignment.BottomCenter).offset(y = (-5).dp).size(4.dp).background(Otx.colors.accent, CircleShape))
}
