package org.opentubex.app.watch

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.LocalMinimumInteractiveComponentSize
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.roundToInt
import kotlinx.serialization.json.put
import org.opentubex.app.core.t
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtCard
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.IconButtonVariant
import org.opentubex.app.design.Otx
import org.opentubex.app.design.RoundRipple
import org.opentubex.app.design.scrollsOverflow
import org.opentubex.app.design.userText
import org.opentubex.app.items.SubscribeButton
import org.opentubex.app.items.cards.ItemImage
import org.opentubex.app.items.cards.clickableLink
import org.opentubex.app.items.pageLink
import org.opentubex.app.items.registryName
import org.opentubex.app.items.videoMorphTarget
import org.opentubex.app.player.WatchHandle
import org.opentubex.app.player.overlays.PAID_PROMOTION_HELP
import org.opentubex.app.player.stage.PlayerStage
import org.opentubex.app.player.stage.ShortsFeedView
import org.opentubex.app.player.stage.keepsWheel
import org.opentubex.app.player.stage.shortsSwipe
import org.opentubex.app.shell.pages.LocalPage
import org.opentubex.app.shell.pages.LocalPagePadding

/** Below the video of a phone: what it links to, and whether it is paid for. */
private val BAND = 48.dp
/** A sheet over a Short leaves this much of it in view. */
private const val FREE_SHARE = 0.3f
private val PANEL_WIDTH = 420.dp
private val MAX_WIDTH = 600.dp
private val TITLE_INSET = 12.dp
/** Where the actions have labels. */
private val RAIL_WIDTH = 72.dp

/** Where what belongs to a Short is, as in Watch.scss. */
private enum class ShortsLayout {
    /** The video fills the page of a phone, with its actions on it. They lead to the title and the channel. */
    Fill,
    /** Low windows leave the video narrow, with its title and its actions at the edges of the page. */
    Low,
    /** Tablets without room beside the video have the title and the channel below it. */
    Stacked,
    /** The title and the channel stand before the video, and its actions after it. */
    Wide,
}

/** A Short: the video, its title, channel and actions, and a swipe opens the next one. */
@Composable
internal fun ShortsPage(ui: WatchUi, handle: WatchHandle?, isPreview: Boolean) = BoxWithConstraints(Modifier.fillMaxSize()) {
    val state = ui.state ?: WatchState(loading = true)
    val shorts = state.shorts ?: ShortsState()
    val video = ui.video
    val window = Otx.window
    val isPhone = window.isPhone
    val layout = when {
        window.isLowLandscape -> ShortsLayout.Low
        !window.isTablet -> ShortsLayout.Fill
        maxWidth <= 900.dp -> ShortsLayout.Stacked
        else -> ShortsLayout.Wide
    }
    // A low window is seldom too narrow for the title.
    val showsTitle = if (layout == ShortsLayout.Low) window.width >= 480.dp else layout != ShortsLayout.Fill
    val showsLabels = layout == ShortsLayout.Wide
    val bottom = LocalPagePadding.current.calculateBottomPadding()
    val playerHeight = (maxHeight - when (layout) {
        ShortsLayout.Fill -> bottom + BAND
        ShortsLayout.Low -> bottom
        else -> bottom + 20.dp
    }).let { if (layout == ShortsLayout.Stacked) minOf(it, minOf(MAX_WIDTH, maxWidth - 32.dp) * 16 / 9) else it }
    val isPanelOpen = if (isPhone) ui.panel != null else openPanel(state.panels) != null
    val page = LocalPage.current
    DisposableEffect(page) {
        page?.allowsPullToRefresh = false
        onDispose { page?.allowsPullToRefresh = true }
    }
    val feed = handle?.model?.shortsFeed
    val swipes = if (feed == null || isPreview) Modifier else Modifier.shortsSwipe(feed, isSwipeable = !isPanelOpen)
    val stage = @Composable { place: Modifier ->
        val modifier = if (isPreview) place else place.videoMorphTarget()
        val content: @Composable BoxScope.() -> Unit = {
            if (handle != null) PlayerArea(
                ui, handle, Modifier.fillMaxSize(), isPreview, showsNotice = layout != ShortsLayout.Low,
                // The actions lie over the video.
                noticeMargin = if (layout == ShortsLayout.Fill || layout == ShortsLayout.Stacked) 58.dp else null,
            )
        }
        if (handle == null || isPreview) Box(modifier.background(Color.Black), content = content)
        else ShortsFeedView(handle.model, isFullscreen = false, modifier, content)
    }
    val rail = @Composable { modifier: Modifier -> ActionRail(ui, video, state, shorts, showsMetadata = !showsTitle, showsLabels, { feed?.go(it) }, modifier) }
    val about = @Composable { modifier: Modifier, maxLines: Int ->
        Column(modifier, Arrangement.spacedBy(8.dp, Alignment.Bottom)) {
            if (state.paidPromotion) PaidPromotion(ui)
            if (video != null && !video.loading && !state.isPrivate) {
                if (layout != ShortsLayout.Low) ShortChannel(ui, video)
                if (showsTitle) ShortTitle(video, maxLines = maxLines) { openMetadata(ui, isPhone) }
            }
            LinkedVideo(ui, video)
        }
    }

    when (layout) {
        ShortsLayout.Fill -> Box(Modifier.fillMaxWidth().height(playerHeight + BAND)) {
            stage(Modifier.fillMaxWidth().height(playerHeight).then(swipes))
            rail(Modifier.align(Alignment.TopEnd).height(playerHeight).padding(top = 60.dp, end = 8.dp, bottom = 14.dp))
            Row(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(BAND).padding(horizontal = 12.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                if (state.paidPromotion) PaidPromotion(ui)
                LinkedVideo(ui, video)
            }
        }
        ShortsLayout.Low -> Box(Modifier.fillMaxWidth().height(playerHeight).clipToBounds().then(swipes)) {
            val width = playerHeight * 9 / 16
            stage(Modifier.align(Alignment.Center).fillMaxHeight().width(width).clip(Otx.shapes.medium))
            about(Modifier.align(Alignment.BottomStart).padding(start = 16.dp, bottom = 16.dp).width(minOf(this@BoxWithConstraints.maxWidth * 0.35f, 360.dp, (this@BoxWithConstraints.maxWidth - width) / 2 - 24.dp)), 3)
            rail(Modifier.align(Alignment.TopEnd).fillMaxHeight().padding(top = 12.dp, end = 32.dp, bottom = 8.dp))
            // It belongs to the Short, which a swipe takes away with it.
            if (feed != null && !isPreview && feed.incoming == null) {
                PlayerNotice(ui, PaddingValues(8.dp), Modifier.align(Alignment.Center).width(minOf(560.dp, window.width - 200.dp)).fillMaxHeight().offset { IntOffset(0, feed.offset.roundToInt()) }, isWide = true)
            }
        }
        ShortsLayout.Stacked -> Column(Modifier.fillMaxSize().scrollsOverflow().padding(start = 16.dp, top = 10.dp, end = 16.dp, bottom = bottom + 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
            Box(Modifier.size(playerHeight * 9 / 16, playerHeight)) {
                stage(Modifier.fillMaxSize().clip(Otx.shapes.medium).then(swipes))
                rail(Modifier.align(Alignment.TopEnd).fillMaxHeight().padding(top = 60.dp, end = 8.dp, bottom = 14.dp))
            }
            about(Modifier.fillMaxWidth(), 5)
        }
        ShortsLayout.Wide -> Row(Modifier.fillMaxWidth().height(playerHeight).then(swipes).padding(top = 10.dp), Arrangement.spacedBy(16.dp, Alignment.CenterHorizontally)) {
            Box(Modifier.weight(1f).fillMaxHeight()) { about(Modifier.align(Alignment.BottomEnd).widthIn(max = 560.dp).fillMaxWidth().padding(start = 16.dp, bottom = 16.dp), 5) }
            stage(Modifier.fillMaxHeight().width(playerHeight * 9 / 16).clip(Otx.shapes.medium))
            Box(Modifier.weight(1f).fillMaxHeight()) {
                rail(Modifier.align(Alignment.BottomStart).fillMaxHeight().padding(bottom = 14.dp))
                // The buttons beside the video stay in reach.
                TabletPanel(ui, state, Modifier.padding(start = RAIL_WIDTH + 12.dp).align(Alignment.TopEnd).fillMaxHeight())
            }
        }
    }
    // Clear of the buttons on the video.
    if (!isPhone && (layout == ShortsLayout.Fill || layout == ShortsLayout.Stacked)) TabletPanel(ui, state, Modifier.align(Alignment.TopEnd).height(playerHeight).padding(top = 10.dp, end = 58.dp))
    if (isPhone && !isPreview) PageSheet(ui, { 0f }, minTopShare = if (layout == ShortsLayout.Fill) FREE_SHARE else 0f)
}

/** What a Short that fills the window tells beside itself, or over its lower corner. */
@Composable
internal fun FullscreenShortAbout(handle: WatchHandle, modifier: Modifier) {
    val ui = rememberWatchUi(handle)
    val state = ui.state ?: return
    val video = ui.video ?: return
    Column(modifier, Arrangement.spacedBy(8.dp, Alignment.Bottom)) {
        if (state.paidPromotion) PaidPromotion(ui)
        if (video.loading || state.isPrivate) return@Column
        if (!Otx.window.isLowLandscape) ShortChannel(ui, video, isOnVideo = true)
        ShortTitle(video, isOnVideo = true) { PlayerStage.docks.toggle("metadata", PlayerStage.isPortrait) }
    }
}

@Composable
private fun ShortTitle(video: Video, isOnVideo: Boolean = false, maxLines: Int = Int.MAX_VALUE, onClick: () -> Unit) = Text(
    // Its text stands below the channel, and what shows its focus around it.
    video.title, Modifier.offset(x = -TITLE_INSET).clip(Otx.shapes.medium).clickable(role = Role.Button, onClick = onClick).padding(TITLE_INSET, 8.dp).semantics { heading() },
    maxLines = maxLines, overflow = TextOverflow.Ellipsis, style = Otx.type.rowTitle.copy(fontSize = 20.sp, lineHeight = 26.sp).on(isOnVideo).userText(),
)

/** White with a shadow, where the video can be behind it. */
@Composable
private fun TextStyle.on(isOnVideo: Boolean): TextStyle =
    if (isOnVideo) copy(color = Color.White, shadow = Shadow(Color.Black.copy(alpha = 0.85f), Offset(0f, 2f), blurRadius = with(LocalDensity.current) { 6.dp.toPx() })) else this

private fun openMetadata(ui: WatchUi, isPhone: Boolean) = if (isPhone) ui.open(WatchPanel.Metadata) else ui.toggle(WatchPanel.Metadata)

@Composable
private fun ShortChannel(ui: WatchUi, video: Video, isOnVideo: Boolean = false) {
    val channel = video.channel
    if (channel.pending) return
    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp), itemVerticalAlignment = Alignment.CenterVertically) {
        val link = channel.route?.let { pageLink(it, channel.name, channel.thumbnail) }
        if (!channel.hidden) Row(
            Modifier.clip(Otx.shapes.full).then(if (link == null) Modifier else Modifier.clickableLink(null, { ui.items.openLinkMenu(link) }, RoundRipple) { ui.items.openLink(link) }),
            Arrangement.spacedBy(8.dp),
            Alignment.CenterVertically,
        ) {
            FtAvatar(channel.thumbnail, 36.dp)
            Text(channel.name, Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.label.copy(fontWeight = FontWeight.SemiBold).on(isOnVideo).userText())
            if (channel.verified) FtIcon("verified", t("Channel.Verified"), Modifier.size(15.dp), if (isOnVideo) Color.White.copy(alpha = 0.8f) else Otx.colors.textSecondary)
        }
        if (channel.showsSubscribe && channel.id.isNotEmpty()) SubscribeButton(channel.id, channel.name, Modifier.padding(5.dp), thumbnail = channel.thumbnail, count = channel.subscriberCount)
    }
}

@Composable
private fun PaidPromotion(ui: WatchUi) = Chip("money-check-dollar", t("Video.Includes paid promotion")) { ui.navigator.openLink(PAID_PROMOTION_HELP) }

/** The video that the Short is a part of. */
@Composable
private fun LinkedVideo(ui: WatchUi, video: Video?) {
    val linked = video?.linkedVideo ?: return
    val link = pageLink("/watch/${linked.videoId}", linked.title)
    Chip("play", linked.title, onMenu = { ui.items.openLinkMenu(link) }) { ui.items.openLink(link) }
}

@Composable
private fun Chip(icon: String, label: String, onMenu: (() -> Unit)? = null, onClick: () -> Unit) = Row(
    Modifier.clip(Otx.shapes.full).background(Otx.colors.cardInset).rowButton(onClick, shape = Otx.shapes.full, onMenu = onMenu).heightIn(min = 36.dp).widthIn(max = 280.dp).padding(horizontal = 12.dp),
    Arrangement.spacedBy(6.dp),
    Alignment.CenterVertically,
) {
    FtIcon(icon, null, Modifier.size(16.dp))
    Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.label.userText())
}

/** @param showsMetadata whether a button leads to what the title does elsewhere */
@Composable
private fun ActionRail(ui: WatchUi, video: Video?, state: WatchState, shorts: ShortsState, showsMetadata: Boolean, showsLabels: Boolean, onNavigate: (Int) -> Unit, modifier: Modifier) {
    val isPhone = Otx.window.isPhone
    val panels = state.panels
    fun panel(panel: WatchPanel) = if (isPhone) ui.open(panel) else ui.toggle(panel)

    @Composable
    fun Action(icon: String, title: String, label: String = title, isOpen: Boolean = false, tint: Color = Color.Unspecified, onClick: () -> Unit) =
        RailButton(icon, title, isOpen, tint = tint, label = label.takeIf { showsLabels }, onClick = onClick)

    Column(modifier.scrollsOverflow(), Arrangement.spacedBy(8.dp, Alignment.Bottom), Alignment.CenterHorizontally) {
        if (shorts.previous != null || shorts.next != null) {
            RailButton("arrow-up", t("Video.Previous"), isEnabled = shorts.previous != null) { onNavigate(-1) }
            RailButton("arrow-down", t("Video.Next"), isEnabled = shorts.next != null) { onNavigate(1) }
        }
        if (video == null || state.loading) return@Column
        if (!state.isPrivate && showsMetadata) Action("circle-info", t("Video.Metadata"), isOpen = panels.metadataOpen) { panel(WatchPanel.Metadata) }
        if (panels.comments) Action("message", t(if (panels.commentsOpen) "Comments.Hide Comments" else "Comments.Show Comments"), isOpen = panels.commentsOpen) { panel(WatchPanel.Comments) }
        if (panels.transcript) Action("file-lines", t(if (panels.transcriptOpen) "Video.Transcript.Hide" else "Video.Transcript.Show"), t("Video.Transcript.Title"), panels.transcriptOpen) { panel(WatchPanel.Transcript) }
        if (state.isPrivate) return@Column
        if (panels.sponsorBlock) Action("shield-halved", t("Video.Player.SponsorBlock.OpenInfoPanel"), t("Settings.SponsorBlock Settings.SponsorBlock Settings"), panels.sponsorBlockOpen) { panel(WatchPanel.SponsorBlock) }
        val actions = state.actions.associateBy(WatchAction::id)
        actions["share"]?.let { Action("share-nodes", it.label) { shareVideo(ui, state) } }
        actions["addToPlaylist"]?.let { action -> Action(action.icon ?: "playlist-add", action.label) { runTool(ui, video, state, "addToPlaylist") } }
        state.quickBookmark?.let { bookmark -> Action(registryName(bookmark.icon ?: "bookmark"), bookmark.label, tint = if (bookmark.saved) Otx.colors.favorite else Color.Unspecified) { ui.run("watch.action") { put("id", "quickBookmark") } } }
        val channel = video.channel
        if (channel.id.isNotEmpty() && channel.thumbnail != null) {
            val open = channel.route?.let { Modifier.clickableLink(pageLink(it, channel.name, channel.thumbnail)) } ?: Modifier
            ItemImage(channel.thumbnail, Modifier.size(42.dp).clip(Otx.shapes.small).then(open).semantics { contentDescription = channel.name })
        }
    }
}

@Composable
private fun RailButton(icon: String, title: String, isOpen: Boolean = false, isEnabled: Boolean = true, tint: Color = Color.Unspecified, label: String? = null, onClick: () -> Unit) {
    val button = @Composable {
        // It takes touches a little around it, which must not move the others away.
        CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides 42.dp) {
            FtIconButton(
                icon, title, onClick, variant = IconButtonVariant.Base, size = 42.dp, iconSize = 22.dp, enabled = isEnabled, selected = if (isOpen) true else null,
                tint = if (isOpen) Otx.colors.accent else tint,
            )
        }
    }
    if (label == null) return button()
    Column(Modifier.width(RAIL_WIDTH), Arrangement.spacedBy(2.dp), Alignment.CenterHorizontally) {
        button()
        // The button says it already.
        Text(label, Modifier.clearAndSetSemantics {}, maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center, style = Otx.type.caption.copy(fontSize = 10.sp, lineHeight = 13.sp))
    }
}

private fun openPanel(panels: Panels): WatchPanel? = when {
    panels.metadataOpen -> WatchPanel.Metadata
    panels.commentsOpen -> WatchPanel.Comments
    panels.sponsorBlockOpen -> WatchPanel.SponsorBlock
    panels.transcriptOpen -> WatchPanel.Transcript
    panels.chaptersOpen -> WatchPanel.Chapters
    else -> null
}

/** The open panel lies over the page of a tablet. */
@Composable
private fun TabletPanel(ui: WatchUi, state: WatchState, modifier: Modifier) {
    val open = openPanel(state.panels) ?: return
    FtCard(modifier.widthIn(max = PANEL_WIDTH).padding(end = 10.dp, bottom = 10.dp).keepsWheel(), padding = PaddingValues(0.dp)) {
        WatchPanelContent(ui, open, PanelPlace.Card, { ui.toggle(open) })
    }
}
