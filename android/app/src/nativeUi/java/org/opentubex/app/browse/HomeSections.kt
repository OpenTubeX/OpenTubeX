package org.opentubex.app.browse

import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.layout.onVisibilityChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import org.opentubex.app.core.t
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtHelp
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.LoaderSize
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.Tone
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.userText
import org.opentubex.app.items.ItemIcon
import org.opentubex.app.items.ItemList
import org.opentubex.app.items.ItemShelf
import org.opentubex.app.items.LinkTarget
import org.opentubex.app.items.act
import org.opentubex.app.items.cards.BlockedCover
import org.opentubex.app.items.cards.MediaTile
import org.opentubex.app.items.cards.clickableLink
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.model.ContentType
import org.opentubex.app.model.HomeSection
import org.opentubex.app.model.LabeledValue
import org.opentubex.app.model.ListItem
import org.opentubex.app.shell.Route

/** Recommendations count as seen once this much of their card stayed in view this long, so scrolling past does not count. */
private const val SEEN_SHARE = 0.6f
private const val SEEN_MS = 1000L

@Serializable
private data class SeenRecommendations(val page: String, val keys: List<String>)

@Serializable
private data class RecommendationFeedback(val page: String, val key: String, val type: String)

/** The last card ends 16 dp below its content, and each starts 3 dp above its own. */
@Composable
internal fun SectionHeading(title: String, icon: String?, info: String? = null, trailing: @Composable (showsLabels: Boolean) -> Unit) = HeadingRow(
    Modifier.fillMaxWidth().padding(top = if (showsSectionCards()) 3.dp else 19.dp).heightIn(min = 48.dp), gap = if (Otx.window.pageWidth <= 520.dp) 0.dp else 16.dp, wraps = true,
    title = {
        val isLarge = Otx.window.pageWidth > 420.dp
        val style = Otx.type.sectionTitle.copy(fontSize = if (isLarge) 24.sp else 19.2.sp, lineHeight = if (isLarge) 30.sp else 25.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.sp)
        // The space that browsers leave around such a heading
        Row(Modifier.padding(vertical = with(LocalDensity.current) { (style.fontSize * 0.83f).toDp() }), verticalAlignment = Alignment.CenterVertically) {
            icon?.let { ItemIcon(it, null, if (isLarge) Modifier.size(30.dp, 28.8.dp) else Modifier.size(24.dp, 23.dp), Otx.colors.primary) }
            Text(title, Modifier.weight(1f, fill = false).padding(start = if (isLarge) 10.dp else 8.dp).semantics { heading() }, style = style)
            if (info != null) FtHelp(info, Modifier.padding(start = 4.dp))
        }
    },
    actions = trailing,
)

/**
 * A title with actions at the end of its row. They show without their labels
 * where those leave too little room for the title.
 *
 * @param wraps whether the title can take several lines, so that it only needs room for its longest word
 */
@Composable
internal fun HeadingRow(modifier: Modifier, gap: Dp, wraps: Boolean, title: @Composable () -> Unit, actions: @Composable (showsLabels: Boolean) -> Unit) =
    SubcomposeLayout(modifier) { constraints ->
        val space = gap.roundToPx()
        val heading = subcompose("title", title).single()
        val needed = if (wraps) heading.minIntrinsicWidth(Constraints.Infinity) else heading.maxIntrinsicWidth(Constraints.Infinity)
        fun row(showsLabels: Boolean) = subcompose(showsLabels) { Row(verticalAlignment = Alignment.CenterVertically) { actions(showsLabels) } }.single()
        val labeled = row(showsLabels = true)
        val fits = needed + space + labeled.maxIntrinsicWidth(Constraints.Infinity) <= constraints.maxWidth
        val end = (if (fits) labeled else row(showsLabels = false)).measure(Constraints(maxWidth = constraints.maxWidth))
        val start = heading.measure(Constraints(maxWidth = (constraints.maxWidth - end.width - space).coerceAtLeast(0)))
        val height = maxOf(start.height, end.height, constraints.minHeight)
        layout(constraints.maxWidth, height) {
            start.placeRelative(0, (height - start.height) / 2)
            end.placeRelative(constraints.maxWidth - end.width, (height - end.height) / 2)
        }
    }

/** Leads to the page or tab that shows all of a section. */
@Composable
internal fun ViewAll(section: HomeSection, actions: HomeActions, showsLabel: Boolean = true, modifier: Modifier = Modifier) {
    val route = section.route
    if (route == null && !section.hasTab && section.id != "recentDownloads") return
    val cards = rememberItemActions()
    val interactions = remember { MutableInteractionSource() }
    val label = t("Home Page.View all")
    val shown = if (section.hasTab) actions.tabRoute(section.id).fullPath else route
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val isNarrow = Otx.window.pageWidth <= 520.dp
    val style = PressStyle(Color.Transparent, colors.pressed, colors.pressed, 20.dp * roundness, 12.dp * roundness, focus = colors.primary, focusContrast = colors.focusContrast)
    Row(
        modifier
            .pressSurface(interactions, style)
            .clickableLink(interactions, shown?.let { { cards.openLinkMenu(LinkTarget(it, label)) } }) {
                if (section.hasTab) actions.showTab(section.id) else if (route != null) actions.navigator.open(Route(route)) else openDownloads()
            }
            .defaultMinSize(Otx.window.touchTarget, Otx.window.touchTarget)
            .padding(start = if (isNarrow) 8.dp else 12.dp, end = if (isNarrow) 8.dp else 16.dp),
        Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
        Alignment.CenterVertically,
    ) {
        FtIcon("arrow-right", label.takeUnless { showsLabel }, Modifier.size(19.2.dp))
        if (showsLabel) Text(label, maxLines = 1, style = Otx.type.rowTitle)
    }
}

private fun openDownloads() = org.opentubex.app.items.Effects.run(org.opentubex.app.model.Effect.Settings("downloads"))

@Composable
internal fun RefreshFeedButton(isLoading: Boolean, onClick: () -> Unit) =
    FtIconButton("arrows-rotate", t("KeyboardShortcutPrompt.Refresh"), onClick, enabled = !isLoading, spins = isLoading)

/** The entries of a section as a row of tiles. */
@Composable
internal fun HomeShelf(section: HomeSection, list: ItemList, actions: HomeActions, countsViews: Boolean = false) {
    val cards = rememberItemActions()
    val isActivity = section.id == "recentDownloads" || section.id == "reminders"
    ItemShelf(list, section.label, itemWidth = if (isActivity) 320.dp else 260.dp, gap = if (isActivity) 10.dp else 12.dp) { item ->
        if (isActivity) return@ItemShelf ActivityRow(item, cards.menuOf(item, target = null)) { actions.open(section.id, item) }
        val tile = @Composable {
            MediaTile(item, cards, if (countsViews) Modifier.reportsSeen(actions.page, item) else Modifier, list.id, { actions.open(section.id, it) }) { item.contentType?.let { ContentKind(it) } }
        }
        if (item.blocked) BlockedCover({ cards.reveal(list.target(item)) }) { tile() } else tile()
    }
}

/** Tells what kind of upload a tile is, as these feeds mix them. */
@Composable
private fun BoxScope.ContentKind(kind: ContentType) = Row(
    Modifier.align(Alignment.TopStart).padding(6.dp).background(Color.Black.copy(alpha = 0.75f), Otx.shapes.extraSmall).padding(horizontal = 6.dp, vertical = 4.dp),
    Arrangement.spacedBy(4.dp),
    Alignment.CenterVertically,
) {
    FtIcon(kind.icon, null, Modifier.size(14.dp), Color.White)
    Text(kind.text, color = Color.White, maxLines = 1, style = Otx.type.caption.copy(lineHeight = 12.sp))
}

/** A download or reminder, by its name and state. */
@Composable
private fun ActivityRow(item: ListItem, onMenu: (() -> Unit)?, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val style = PressStyle(colors.cardInset, colors.pressed, colors.pressed, 12.dp * roundness, 8.dp * roundness, focus = colors.primary, focusContrast = colors.focusContrast)
    Row(
        Modifier.fillMaxWidth().pressSurface(interactions, style).clickableLink(interactions, onMenu, onClick = onClick).padding(12.dp),
        Arrangement.spacedBy(12.dp),
        Alignment.CenterVertically,
    ) {
        Box(Modifier.size(40.dp).background(colors.primary.copy(alpha = 0.16f).compositeOver(colors.card), CircleShape), Alignment.Center) {
            item.icon?.let { ItemIcon(it, null, Modifier.size(20.dp), colors.primary) }
        }
        Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
            Text(item.title, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.body.copy(fontWeight = FontWeight.Bold).userText())
            item.description?.let { Text(it, color = colors.textTertiary, style = Otx.type.plain) }
        }
    }
}

/** How long the user watched today and this week. */
@Composable
internal fun WatchStats(stats: List<LabeledValue>) {
    val isStacked = Otx.window.width <= 520.dp
    val box = @Composable { stat: LabeledValue, modifier: Modifier ->
        Column(
            modifier.background(Otx.colors.primary.copy(alpha = 0.16f).compositeOver(Otx.colors.card), Otx.shapes.large).padding(18.dp).semantics(mergeDescendants = true) {},
            Arrangement.spacedBy(8.dp),
        ) {
            Text(stat.label, color = Otx.colors.textTertiary, style = Otx.type.plain)
            Text(stat.value, style = Otx.type.pageTitle.copy(letterSpacing = (-0.01).em))
        }
    }
    if (isStacked) Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { for (stat in stats) box(stat, Modifier.fillMaxWidth()) }
    else Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { for (stat in stats) box(stat, Modifier.weight(1f)) }
}

/** What was on screen for a while teaches the next feed. The core leaves out incognito tabs. */
@Composable
private fun Modifier.reportsSeen(page: String, item: ListItem): Modifier =
    onVisibilityChanged(minDurationMs = SEEN_MS, minFractionVisible = SEEN_SHARE) { isVisible -> if (isVisible) act("home.recommendationsSeen", SeenRecommendations(page, listOf(item.key))) }

/** A recommended video, and what the user thinks of it. */
@Composable
internal fun RecommendationCard(item: ListItem, page: String, card: @Composable () -> Unit) = Column(Modifier.reportsSeen(page, item)) {
    card()
    val feedback = item.feedback ?: return@Column
    // The card itself says why it is recommended.
    Row(Modifier.padding(bottom = 12.dp), Arrangement.spacedBy(8.dp)) {
        val send = { type: String -> act("home.feedback", RecommendationFeedback(page, item.key, type)) }
        val label = { name: String, value: String -> t("Display Label", "label" to t(name), "value" to value) }
        val likes = feedback == "positive"
        val dislikes = feedback == "dismiss"
        FtIconButton(if (likes) "thumbs-up-filled" else "thumbs-up", label("Home Page.More like this", item.title), { send("positive") }, Modifier.semantics { toggleableState = ToggleableState(likes) })
        FtIconButton(if (dislikes) "thumbs-down-filled" else "thumbs-down", label("Home Page.Not interested", item.title), { send("dismiss") }, Modifier.semantics { toggleableState = ToggleableState(dislikes) })
        FtIconButton("eye-slash", label("Home Page.Hide this channel", item.channel?.name.orEmpty()), { send("blockChannel") })
    }
}

/** The end of a feed that loads more only when asked. */
@Composable
internal fun MoreButton(list: ItemList) {
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
        list.info.error?.let { FtStatusMessage(it, isError = true, compact = true) }
        if (list.info.loadingMore) FtLoader(LoaderSize.Compact)
        else FtButton(t("Subscriptions.Load More Videos"), { scope.launch { list.loadNext() } }, icon = "angle-down", tone = Tone.Primary)
    }
}
