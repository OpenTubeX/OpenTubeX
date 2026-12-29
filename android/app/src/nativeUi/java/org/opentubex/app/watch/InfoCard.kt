package org.opentubex.app.watch

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.put
import org.opentubex.app.core.t
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.SelectionContainer
import org.opentubex.app.design.ShimmerHost
import org.opentubex.app.design.SkeletonLine
import org.opentubex.app.design.TooltipArea
import org.opentubex.app.design.shimmer
import org.opentubex.app.design.userText
import org.opentubex.app.items.ChannelTarget
import org.opentubex.app.items.SubscribeButton
import org.opentubex.app.items.cards.DeArrowToggle
import org.opentubex.app.items.cards.WrapRow
import org.opentubex.app.items.cards.clickableLink
import org.opentubex.app.items.sheets.Collaborator
import org.opentubex.app.items.sheets.showCollaborators
import org.opentubex.app.shell.PagePreview
import org.opentubex.app.shell.Route

/**
 * The title of the video, its channel and what can be done with it.
 *
 * @param isPhone the narrow layout, with labels below the buttons and likes among them
 * @param hidesStats the description card below shows them instead
 */
@Composable
internal fun InfoCard(ui: WatchUi, video: Video, state: WatchState?, isPhone: Boolean, hidesStats: Boolean, modifier: Modifier = Modifier, hidesPanels: Boolean = false) =
    PageCard(modifier) {
        val cards = LocalPageCards.current
        // Below the title where there is little room beside it
        val stacksLikes = cards != PageCards.OnPage || Otx.window.width <= 680.dp
        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            val likes = state?.likes
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
                Column(Modifier.weight(1f), Arrangement.spacedBy(10.dp)) {
                    Title(ui, video)
                    // Narrow cards keep room for a second line, which the views and the category often need
                    if (!hidesStats) video.stats?.let {
                        BoxWithConstraints {
                            if (maxWidth <= 520.dp) Spacer(Modifier.height(40.5.dp))
                            StatsLine(it, video.category)
                        }
                    }
                }
                if (!isPhone && !stacksLikes && likes != null) LikeCounts(likes, onRate = { rating -> ui.rate(rating) })
            }
            if (!isPhone && stacksLikes && likes != null) LikeCounts(likes, onRate = { rating -> ui.rate(rating) })
            if (isPhone) {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    ChannelRow(ui, video, isPhone = true, Modifier.fillMaxWidth())
                    PhoneToolbar(ui, video, state)
                }
            } else {
                WideToolbar(ui, video, state, hidesPanels) { ChannelRow(ui, video, isPhone = false) }
            }
        }
    }

@Composable
private fun Title(ui: WatchUi, video: Video) = Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
    val style = Otx.type.sectionTitle.copy(fontSize = 22.sp, lineHeight = 28.6.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.01).em)
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        SelectionContainer(Modifier.weight(1f)) {
            SpanText(video.titleSpans.ifEmpty { listOf(Span(video.title)) }, style, ui.navigator::openLink, Modifier.semantics { heading() })
        }
        video.deArrow?.let { DeArrowToggle(it.showsOriginal) { ui.run("watch.toggleOriginalTitle") } }
    }
    val badges = video.badges
    if (badges.unlisted || badges.ageRestricted || badges.aiGenerated || badges.sponsorBlock != null) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (badges.unlisted) VideoBadge("eye-slash", t("Video.Unlisted"))
            if (badges.ageRestricted) VideoBadge("user-lock", t("Video.Age Restricted Badge"))
            if (badges.aiGenerated) VideoBadge("circle-info", t("Video.AI"), t("Video.AI-generated content"))
            if (badges.sponsorBlock != null) VideoBadge("shield-halved", badges.sponsorBlock)
        }
    }
}

@Composable
private fun VideoBadge(icon: String, text: String, description: String = text) = Row(
    Modifier
        .clip(Otx.shapes.small)
        .background(Otx.colors.cardInset)
        .semantics { contentDescription = description }
        .padding(horizontal = 5.dp, vertical = 2.dp),
    Arrangement.spacedBy(3.dp),
    Alignment.CenterVertically,
) {
    FtIcon(icon, null, Modifier.size(16.dp))
    Text(text, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.supporting.copy(fontSize = 13.sp, lineHeight = 18.sp, fontWeight = FontWeight.Medium))
}

/** Everything about when the video came out and how often it was watched. */
@Composable
internal fun StatsLine(stats: VideoStats, category: String?, modifier: Modifier = Modifier) {
    if (stats.pending) return ShimmerHost { Box(modifier.size(160.dp, 14.dp).shimmer(Otx.shapes.extraSmall)) }
    WrapRow(14.dp, modifier, rowGap = if (LocalPageCards.current == PageCards.Flat) 0.dp else 4.dp) {
        if (stats.premiereStarted != null) Stat("tower-broadcast", stats.premiereStarted)
        else if (stats.date != null) Stat("calendar-days", stats.date, stats.dateLabel)
        if (stats.timeAgo != null && stats.premiereStarted == null) Stat("clock", stats.timeAgo)
        if (stats.views != null) Stat("eye", stats.views)
        if (category != null) Stat("icons", category, t("Description.Video Category"))
    }
}

/** @param label what the text is, for a screen reader and the tooltip */
@Composable
private fun Stat(icon: String, text: String, label: String? = null) = TooltipArea(label?.let { "$it $text" }) {
    Row(Modifier.semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
        FtIcon(icon, label, Modifier.size(17.dp), Otx.colors.textTertiary)
        Text(text, color = Otx.colors.textTertiary, style = Otx.type.plainSmall)
    }
}

/** The channel, or the channels that made the video together, with the button to subscribe. */
@Composable
private fun ChannelRow(ui: WatchUi, video: Video, isPhone: Boolean, modifier: Modifier = Modifier) {
    val channel = video.channel
    val isLive = video.isLive
    val avatar = if (isPhone) 40.dp else 56.dp
    // A video that is gone has no channel either.
    if (!channel.pending && channel.name.isEmpty() && channel.id.isEmpty()) return
    if (!channel.hidden && channel.pending) return ChannelSkeleton(avatar, channel.showsSubscribe, isPhone, modifier)
    if (!channel.hidden && channel.collaborators.size > 1) return CollaborationRow(ui, channel, isLive, modifier)
    Row(modifier.heightIn(min = if (!isPhone) 56.dp else if (channel.showsSubscribe) 58.dp else 48.dp), verticalAlignment = Alignment.CenterVertically) {
        val open = channel.route?.let { route ->
            Modifier.clickableLink(onMenu = { ui.items.openChannelMenu(ChannelTarget(channel.id, channel.name, channel.thumbnail)) }) {
                ui.navigator.open(Route(route), PagePreview(channel.name, avatar = channel.thumbnail))
            }
        } ?: Modifier
        if (!channel.hidden) {
            // The name beside it leads to the same place.
            LiveAvatar(channel.thumbnail, avatar, isLive, Modifier.clearAndSetSemantics {}.focusProperties { canFocus = false }.clip(CircleShape).then(open))
            Spacer(Modifier.width(if (isPhone) 4.dp else 10.dp))
        }
        // The padding keeps round corners off the text.
        val name = @Composable { shape: Modifier ->
            Column(shape.clip(Otx.shapes.small).then(open).padding(horizontal = 6.dp)) {
                ChannelName(channel)
                if (isPhone && channel.subscribersText != null) Text(channel.subscribersText, color = Otx.colors.textTertiary, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.supporting.copy(fontSize = 13.sp, lineHeight = 17.sp))
            }
        }
        if (isPhone) {
            if (!channel.hidden) name(Modifier.weight(1f)) else Spacer(Modifier.weight(1f))
            if (channel.showsSubscribe) {
                Spacer(Modifier.width(10.dp))
                // Leaves the name and count the room that the label does not need.
                SubscribeButton(channel.id, channel.name, Modifier.padding(end = 5.dp), thumbnail = channel.thumbnail, minWidth = 0.dp)
            }
        } else {
            Column(Modifier.widthIn(max = 420.dp).padding(bottom = if (channel.showsSubscribe) 7.dp else 0.dp), Arrangement.spacedBy(5.dp)) {
                if (!channel.hidden) name(Modifier)
                if (channel.showsSubscribe) SubscribeButton(channel.id, channel.name, Modifier.padding(horizontal = 5.dp), thumbnail = channel.thumbnail, count = channel.subscriberCount)
            }
        }
    }
}

@Composable
private fun ChannelName(channel: VideoChannel) = Row(verticalAlignment = Alignment.CenterVertically) {
    Text(channel.name, Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.body.copy(lineHeight = 21.sp, fontWeight = FontWeight.Medium).userText())
    val badge = if (channel.verifiedArtist) "verified-artist" to t("Channel.Official Artist Channel") else if (channel.verified) "verified" to t("Channel.Verified") else null
    if (badge != null) FtIcon(badge.first, badge.second, Modifier.padding(start = 6.dp).size(16.dp), Otx.colors.textTertiary)
}

/** An avatar that says so while its channel streams. */
@Composable
internal fun LiveAvatar(url: String?, size: Dp, isLive: Boolean, modifier: Modifier = Modifier) = Box(contentAlignment = Alignment.BottomCenter) {
    FtAvatar(url, size, modifier)
    if (isLive) LiveBadge()
}

@Composable
private fun LiveBadge() = Text(
    t("Video.Live").uppercase(),
    Modifier.clip(Otx.shapes.extraSmall).background(Color(0xFFFF2222)).padding(horizontal = 4.dp),
    Color.White, maxLines = 1, style = Otx.type.caption.copy(fontSize = 11.sp, lineHeight = 14.sp, fontWeight = FontWeight.Bold),
)

@Composable
private fun CollaborationRow(ui: WatchUi, channel: VideoChannel, isLive: Boolean, modifier: Modifier) = Row(
    modifier
        .clip(Otx.shapes.medium)
        .clickable(role = Role.Button) {
            val channels = channel.collaborators.map { Collaborator(it.id.orEmpty(), it.name, it.subtitle, it.thumbnail, if (channel.route == null || it.id.isNullOrEmpty()) null else "/channel/${it.id}") }
            showCollaborators(channels, ui.navigator)
        }
        .heightIn(min = 48.dp),
    Arrangement.spacedBy(10.dp),
    Alignment.CenterVertically,
) {
    Box(contentAlignment = Alignment.BottomCenter) {
        Row(horizontalArrangement = Arrangement.spacedBy((-12).dp)) {
            for (collaborator in channel.collaborators.take(5)) Box(Modifier.background(Otx.colors.card, CircleShape).padding(2.dp)) { FtAvatar(collaborator.thumbnail, 36.dp) }
        }
        if (isLive) LiveBadge()
    }
    TooltipArea(channel.summary, Modifier.weight(1f, fill = false)) {
        Text(channel.summary, maxLines = 2, overflow = TextOverflow.Ellipsis, style = Otx.type.body.copy(lineHeight = 21.sp, fontWeight = FontWeight.Medium).userText())
    }
}

@Composable
private fun ChannelSkeleton(avatar: Dp, showsSubscribe: Boolean, isPhone: Boolean, modifier: Modifier) = ShimmerHost {
    Row(modifier, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        Box(Modifier.size(avatar).shimmer(CircleShape))
        Box(Modifier.size(132.dp, 14.dp).shimmer(Otx.shapes.extraSmall))
        if (showsSubscribe) {
            // On phones the button stands at the end of the row.
            Spacer(Modifier.weight(1f, fill = isPhone))
            Box(Modifier.size(110.dp, 48.dp).shimmer(Otx.shapes.full))
        }
    }
}

/** Stands for the card until the video is known. [title] is what the link that opened it said. */
@Composable
internal fun InfoSkeleton(title: String?, modifier: Modifier = Modifier) = PageCard(modifier) {
    ShimmerHost {
        if (title.isNullOrEmpty()) Box(Modifier.fillMaxWidth(0.6f).heightIn(min = 22.dp).shimmer(Otx.shapes.small))
        else Text(title, style = Otx.type.sectionTitle.copy(fontSize = 22.sp, lineHeight = 28.6.sp, fontWeight = FontWeight.SemiBold).userText())
        Spacer(Modifier.size(20.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(48.dp).shimmer(CircleShape))
            SkeletonLine(Modifier.width(150.dp))
        }
    }
}

/** Likes and dislikes beside the title, with the bar that compares them. */
@Composable
internal fun LikeCounts(likes: Likes, onRate: (String) -> Unit) {
    if (likes.pending) return ShimmerHost { Box(Modifier.size(96.dp, 28.dp).shimmer(Otx.shapes.full)) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        likes.likePercentage?.let { share ->
            Row(Modifier.width(120.dp).clip(Otx.shapes.full)) {
                val part = (share / 100f).coerceIn(0.001f, 0.999f)
                Box(Modifier.weight(part).heightIn(min = 8.dp).background(Otx.colors.accent))
                Box(Modifier.weight(1f - part).heightIn(min = 8.dp).background(Color(0xFF9E9E9E)))
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            LikePill("LIKE", likes.fullLikes, likes, isFirst = true, isLast = likes.dislikes == null && !likes.canRate, onRate)
            if (likes.canRate || likes.dislikes != null) LikePill("DISLIKE", likes.fullDislikes, likes, isFirst = false, isLast = true, onRate)
        }
    }
}

@Composable
private fun LikePill(rating: String, count: String?, likes: Likes, isFirst: Boolean, isLast: Boolean, onRate: (String) -> Unit) {
    val large = 24.dp * Otx.shapes.roundness
    val small = 4.dp * Otx.shapes.roundness
    val start = if (isFirst) large else small
    val end = if (isLast) large else small
    val shape = RoundedCornerShape(start, end, end, start)
    val isOn = likes.rating == rating
    val label = t(if (rating == "LIKE") "YouTube Account.Like" else "YouTube Account.Dislike")
    Row(
        Modifier
            .clip(shape)
            .background(Otx.colors.cardInset)
            .then(if (likes.canRate) Modifier.rowButton({ onRate(rating) }, shape = shape) else Modifier)
            .semantics { contentDescription = listOfNotNull(label, count).joinToString(" ") }
            .heightIn(min = if (likes.canRate) 48.dp else 24.dp)
            .padding(horizontal = 10.dp, vertical = 2.dp),
        Arrangement.spacedBy(4.dp),
        Alignment.CenterVertically,
    ) {
        val tint = if (isOn) Otx.colors.primary else Otx.colors.text
        FtIcon(likeIcon(rating, isOn), null, Modifier.size(20.dp), tint)
        if (count != null) Text(count, color = tint, maxLines = 1, style = Otx.type.body.copy(lineHeight = 20.sp))
    }
}

/** The registry has the outlined thumbs under their plain names. */
internal fun likeIcon(rating: String, isOn: Boolean): String {
    val name = if (rating == "LIKE") "thumbs-up" else "thumbs-down"
    return if (isOn) "$name-filled" else name
}

internal fun WatchUi.rate(rating: String) = run("watch.rate") { put("rating", rating) }
