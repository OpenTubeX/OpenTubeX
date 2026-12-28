package org.opentubex.app.watch

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.LocalMinimumInteractiveComponentSize
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.IconButtonVariant
import org.opentubex.app.design.Otx
import org.opentubex.app.design.SelectionContainer
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.linkDecoration
import org.opentubex.app.design.ownCardGlow
import org.opentubex.app.design.userText
import org.opentubex.app.items.LinkTarget
import org.opentubex.app.items.cards.ItemImage
import org.opentubex.app.items.cards.clickableLink
import org.opentubex.app.items.pageLink

private const val SHORT_LINES = 5
/** Ends within a line, which shows that there is more. */
private val SHORT_HEIGHT = 86.dp
private val CARD_TOP = 19.dp

/** Whether the description says anything, so that its card shows. */
internal val Video.hasDescription: Boolean get() = description?.isEmpty == false || (description != null && hasDetails)
private val Video.hasDetails get() = disclosures.isNotEmpty() || license != null || games.isNotEmpty() || music.isNotEmpty() || sections.isNotEmpty() || tags.isNotEmpty()

/** The whole description, in the sheet of phones and beside a video that fills the window. */
@Composable
internal fun DescriptionPanel(ui: WatchUi, place: PanelPlace, onClose: () -> Unit, modifier: Modifier = Modifier) {
    Column(modifier) {
        val video = ui.video
        PanelHeader(t("Description.Title"), "align-left", place, onClose)
        if (video == null) return@Column
        // In a sheet, it is a card that scrolls.
        val card = if (place == PanelPlace.Sheet) Modifier.padding(8.dp).ownCardGlow(Otx.shapes.medium) else Modifier
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).then(card).padding(16.dp)) {
            DescriptionBody(ui, video, isShort = false, lead = { video.stats?.let { StatsLine(it, video.category, Modifier.padding(bottom = 12.dp)) } })
        }
    }
}

/** Translates and copies the text. */
private fun descriptionTools(ui: WatchUi, description: Description?): List<PanelAction> = if (description == null || description.isEmpty) emptyList() else listOfNotNull(
    description.translation?.let { PanelAction(if (it.loading) "arrows-rotate" else "language", it.label, isActive = it.shown, isBusy = it.loading) { ui.run("watch.toggleDescriptionTranslation") } },
    PanelAction("copy", t("Description.Copy Description")) { ui.run("watch.copyDescription") },
)

/** The description as a card of wide pages: its first lines, and all of it once it is tapped. */
@Composable
internal fun DescriptionCard(ui: WatchUi, video: Video, modifier: Modifier = Modifier) {
    val description = video.description ?: return
    if (LocalPageCards.current != PageCards.OnPage) return PageCard(modifier) { DescriptionBody(ui, video, isShort = false) }
    var isExpanded by rememberSaveable(video.videoId) { mutableStateOf(description.expanded) }
    var isCut by remember(video.videoId) { mutableStateOf(false) }
    val expands = !isExpanded && (isCut || video.hasDetails)
    val hasFooter = expands || isExpanded && (isCut || video.hasDetails)
    PageCard(modifier, onClick = if (expands) ({ isExpanded = true }) else null, padding = 0.dp) {
        Column(Modifier.fillMaxWidth().animateContentSize(Otx.motion.defaultEffects())) {
            Column(Modifier.padding(start = 16.dp, top = CARD_TOP, end = 16.dp, bottom = if (expands) 0.dp else 16.dp)) {
                DescriptionBody(ui, video, isShort = !isExpanded, isCut = expands, inset = CARD_TOP) { isCut = it }
            }
            if (hasFooter) {
                Spacer(Modifier.fillMaxWidth().height(lineWidth()).background(Otx.colors.divider))
                Row(
                    Modifier.fillMaxWidth().clickable { isExpanded = !isExpanded }.heightIn(min = 40.dp),
                    Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally), Alignment.CenterVertically,
                ) {
                    Text(t(if (isExpanded) "Description.Collapse Description" else "Description.Expand Description"), color = Otx.colors.textSecondary, style = Otx.type.label)
                    FtIcon(if (isExpanded) "angle-up" else "angle-down", null, Modifier.size(iconSizeFor(14.sp)), Otx.colors.textSecondary)
                }
            }
        }
    }
}

/**
 * @param isCut whether there is more than the short text
 * @param inset how far the text is from the top of its card
 * @param lead stands above the text, beside the buttons for it
 */
@Composable
private fun DescriptionBody(ui: WatchUi, video: Video, isShort: Boolean, isCut: Boolean = false, inset: Dp = 16.dp, lead: @Composable () -> Unit = {}, onCut: (Boolean) -> Unit = {}) {
    val description = video.description ?: return
    val tools = descriptionTools(ui, description)
    Box(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(end = if (tools.size > 1) 84.dp else 40.dp)) {
            lead()
            val style = Otx.type.body.copy(fontSize = 17.sp, lineHeight = 23.8.sp)
            val text = @Composable { modifier: Modifier ->
                SpanText(
                    description.spans, style, ui.navigator::openLink, modifier, onTime = ui::seek,
                    maxLines = if (isShort) SHORT_LINES else Int.MAX_VALUE, onTextLayout = { if (isShort) onCut(it.hasVisualOverflow) },
                )
            }
            // A tap on the short text opens it, so it cannot be selected yet. Its links already work, but keys only reach them once it is open, as in WatchVideoDescription.vue.
            if (isShort) Box(Modifier.focusProperties { if (isCut) canFocus = false }.fadesOut(if (isCut) 16.dp else 0.dp).heightIn(max = if (isCut) SHORT_HEIGHT else Dp.Unspecified).clipToBounds()) { text(Modifier.wrapContentHeight(Alignment.Top, unbounded = true)) } else SelectionContainer { text(Modifier) }
        }
        // Closer to the corner of the card than the text
        CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides 40.dp) {
            Row(Modifier.align(Alignment.TopEnd).offset(8.dp, 8.dp - inset), Arrangement.spacedBy(4.dp)) {
                for (tool in tools) FtIconButton(tool.icon, tool.label, tool.onClick, variant = if (tool.isActive) IconButtonVariant.Primary else IconButtonVariant.Base, spins = tool.isBusy)
            }
        }
    }
    if (isShort) return
    // Without a text, the first of them starts at the edge of the card.
    var isFirst = description.spans.isEmpty()
    fun gap(size: Dp) = Modifier.padding(top = if (isFirst) 0.dp else size).also { isFirst = false }
    Column(Modifier.fillMaxWidth()) {
        if (video.disclosures.isNotEmpty()) Disclosures(video.disclosures, gap(24.dp))
        video.license?.let { Text(it, gap(16.dp), style = Otx.type.plain.userText()) }
        if (video.games.isNotEmpty()) {
            SectionHeading(t("Description.Games"), gap(17.dp))
            for (game in video.games) Game(game)
        }
        if (video.music.isNotEmpty()) {
            SectionHeading(t("Description.Music"), gap(17.dp))
            for (track in video.music) Track(track)
        }
        for (section in video.sections) {
            SectionHeading(section.title, gap(17.dp))
            for (item in section.items) MediaRow(item.thumbnail, if (item.route != null) "podcast" else "circle-user", 64.dp, item.route?.let { pageLink(it, item.title) }) {
                MediaTitle(item.title, isLink = item.route != null)
                for (detail in item.details) MediaDetail(detail)
            }
        }
        if (video.tags.isNotEmpty()) {
            Text(t("Description.Video Tags"), gap(16.dp).semantics { heading() }, style = Otx.type.plain.copy(fontWeight = FontWeight.Bold))
            Tags(video.tags)
        }
    }
}

/** The text ends in the card's color, which shows that there is more. */
private fun Modifier.fadesOut(height: Dp): Modifier = graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent {
    drawContent()
    if (height > 0.dp && size.height > height.toPx() * 5) {
        drawRect(Brush.verticalGradient(listOf(Color.Black, Color.Transparent), startY = size.height - height.toPx() * 1.4f, endY = size.height), blendMode = BlendMode.DstIn)
    }
}

@Composable
private fun SectionHeading(text: String, modifier: Modifier) =
    Text(text, modifier.padding(bottom = 8.dp).semantics { heading() }, style = Otx.type.sectionTitle.copy(fontSize = 17.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold).userText())

@Composable
private fun Modifier.opens(link: LinkTarget?): Modifier = if (link == null) this else clickableLink(link)

@Composable
private fun Disclosures(disclosures: List<Disclosure>, modifier: Modifier) = Column(modifier, Arrangement.spacedBy(12.dp)) {
    Text(t("Video.How this was made"), Modifier.semantics { heading() }, style = Otx.type.sheetTitle)
    val style = Otx.type.supporting.copy(fontSize = 15.sp, lineHeight = 21.sp).userText()
    val color = Otx.colors.text.copy(alpha = 0.9f)
    for (disclosure in disclosures) Column {
        Text(disclosure.label, style = style.copy(lineHeight = 19.5.sp, fontWeight = FontWeight.SemiBold))
        if (disclosure.description.isNotEmpty()) Text(disclosure.description, Modifier.padding(top = 4.dp), color, style = style)
        disclosure.attribution?.let { Text(it, Modifier.padding(top = 6.dp), color, style = style) }
    }
}

@Composable
private fun Game(game: VideoGame) = Row(
    Modifier.clip(Otx.shapes.medium).opens(game.route?.let { pageLink(it, game.title, game.thumbnail) }).padding(vertical = 6.dp),
    Arrangement.spacedBy(16.dp),
) {
    if (game.thumbnail != null) ItemImage(game.thumbnail, Modifier.size(160.dp, 224.dp).clip(Otx.shapes.medium), fallbackIcon = "gamepad")
    Column {
        Text(game.title, style = Otx.type.plain.userText())
        game.subtitle?.let { MediaDetail(it) }
    }
}

@Composable
private fun Track(track: MusicTrack) = MediaRow(track.thumbnail, "music", 64.dp, track.route?.let { pageLink(it, track.title) }) {
    MediaTitle(track.title, isLink = track.route != null)
    track.artist?.let { artist -> MediaDetail(artist, Modifier.clip(Otx.shapes.extraSmall).opens(track.artistRoute?.let { pageLink(it, artist) }), isLink = track.artistRoute != null) }
    for (detail in listOfNotNull(track.album, track.label, track.license)) MediaDetail(detail)
}

@Composable
private fun MediaTitle(text: String, isLink: Boolean) = Text(text, textDecoration = linkDecoration().takeIf { isLink }, style = Otx.type.plain.userText())

@Composable
private fun MediaDetail(text: String, modifier: Modifier = Modifier, isLink: Boolean = false) =
    Text(text, modifier, Otx.colors.textSecondary, textDecoration = linkDecoration().takeIf { isLink }, style = Otx.type.plainSmall.userText())

@Composable
private fun MediaRow(image: String?, fallbackIcon: String, size: Dp, link: LinkTarget?, text: @Composable ColumnScope.() -> Unit) = Row(
    Modifier.fillMaxWidth().clip(Otx.shapes.medium).opens(link).padding(vertical = 6.dp),
    Arrangement.spacedBy(12.dp),
    Alignment.CenterVertically,
) {
    if (image != null) ItemImage(image, Modifier.size(size).clip(Otx.shapes.small), fallbackIcon = fallbackIcon)
    Column(Modifier.weight(1f), content = text)
}

@Composable
private fun Tags(tags: List<VideoTag>) = FlowRow(Modifier.fillMaxWidth().padding(top = 12.dp), Arrangement.spacedBy(15.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(5.dp)) {
    val tint = Otx.colors.primary.copy(alpha = 0.16f)
    for (tag in tags) Text(tag.text, Modifier.clip(Otx.shapes.small).background(tint).opens(tag.route?.let { LinkTarget(it, tag.text) }).padding(7.dp), style = Otx.type.plain.userText())
}
