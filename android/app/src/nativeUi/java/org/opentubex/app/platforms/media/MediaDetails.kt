package org.opentubex.app.platforms.media

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import java.util.Locale
import kotlinx.coroutines.delay
import kotlinx.serialization.json.put
import org.opentubex.app.core.t
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.SelectionContainer
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.press
import org.opentubex.app.design.tabular
import org.opentubex.app.design.userText
import org.opentubex.app.items.FollowButton
import org.opentubex.app.items.ItemIcon
import org.opentubex.app.items.cards.WrapRow
import org.opentubex.app.items.cards.pressLink
import org.opentubex.app.items.sheets.showStreamTogether
import org.opentubex.app.watch.LikeCounts
import org.opentubex.app.watch.PageCard
import org.opentubex.app.watch.WatchUi
import org.opentubex.app.watch.WideToolbar

/** The red that Twitch and YouTube mark live channels with. */
private val LIVE_RED = Color(0xFFFF2222)

/** The title, facts and creator of the media, and what to do with it. */
@Composable
internal fun DetailsCard(state: MediaState, ui: MediaUi, watch: WatchUi) = PageCard {
    val likes = watch.state?.likes
    val isNarrow = Otx.window.width <= 680.dp
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
        Column(Modifier.weight(1f), Arrangement.spacedBy(10.dp)) {
            SelectionContainer { Text(state.title, Modifier.semantics { heading() }, style = Otx.type.sectionTitle.copy(fontWeight = FontWeight.SemiBold, lineHeight = 28.6.sp, letterSpacing = (-0.01).em).userText()) }
            if (state.badges.isNotEmpty()) WrapRow(4.dp, rowGap = 4.dp) {
                for (badge in state.badges) Text(
                    badge,
                    Modifier.background(Otx.colors.cardInset, Otx.shapes.small).padding(horizontal = 5.dp, vertical = 2.dp),
                    style = Otx.type.supporting.copy(fontSize = 13.sp, lineHeight = 17.sp, fontWeight = FontWeight.Medium),
                )
            }
            Metrics(state.metrics, state, ui)
            if (state.engagement.isNotEmpty()) Metrics(state.engagement, state, ui)
        }
        if (likes != null && !isNarrow) LikeCounts(likes, onRate = {})
    }
    if (likes != null && isNarrow) Box(Modifier.padding(top = 16.dp)) { LikeCounts(likes, onRate = {}) }
    Box(Modifier.padding(top = 16.dp)) {
        val video = watch.video
        val creator = state.creator?.let { creator -> @Composable { CreatorRow(creator, ui) } }
        if (video == null) creator?.invoke() else WideToolbar(watch, video, watch.state, hidesPanels = false, atEnd = true, creator)
    }
}

@Composable
private fun Metrics(metrics: List<Metric>, state: MediaState, ui: MediaUi) = WrapRow(14.dp, rowGap = 4.dp) {
    val color = Otx.colors.textTertiary
    val style = Otx.type.plainSmall
    for (metric in metrics) {
        val press = when {
            metric.opensTogether && state.together != null -> Modifier.press { showStreamTogether(state.together, ui.navigator) }
            metric.route != null || metric.url != null -> MediaLink(metric.route, metric.url).let { Modifier.pressLink(it.target(metric.text)) { ui.open(it, metric.text) } }
            else -> Modifier
        }
        val text = metric.startedAt?.let { uptime(it) } ?: metric.text
        Row(
            press.then(if (metric.label == null) Modifier else Modifier.semantics(mergeDescendants = true) { contentDescription = "${metric.label} $text" }),
            Arrangement.spacedBy(5.dp), Alignment.CenterVertically,
        ) {
            metric.icon?.let { ItemIcon(it, null, Modifier.size(17.dp), color) }
            Text(text, color = color, style = if (metric.startedAt == null) style else style.tabular())
            if (metric.opensTogether) FtIcon("angle-down", null, Modifier.size(12.dp), color)
        }
    }
}

/** How long a stream runs, which counts on while the page shows. */
@Composable
private fun uptime(startedAt: Long): String {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(startedAt, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                now = System.currentTimeMillis()
                delay(1000 - (now - startedAt).mod(1000L))
            }
        }
    }
    val seconds = ((now - startedAt) / 1000).coerceAtLeast(0)
    return if (seconds >= 3600) String.format(Locale.ROOT, "%d:%02d:%02d", seconds / 3600, seconds / 60 % 60, seconds % 60)
    else String.format(Locale.ROOT, "%d:%02d", seconds / 60, seconds % 60)
}

@Composable
private fun CreatorRow(creator: Creator, ui: MediaUi) {
    val link = creator.link
    val press = if (link == null) Modifier else Modifier.pressLink(link.target(creator.name, creator.avatar)) { ui.open(link, creator.name, creator.avatar) }
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
        if (creator.avatar != null && creator.name.isNotEmpty()) Box(press, Alignment.BottomCenter) {
            FtAvatar(creator.avatar, 56.dp)
            if (creator.isLive) Text(
                t("Video.Live").uppercase(),
                Modifier.offset(y = 6.dp).border(lineWidth(2.dp), Otx.colors.card, Otx.shapes.extraSmall).padding(2.dp).background(LIVE_RED, Otx.shapes.extraSmall).padding(horizontal = 5.dp),
                Color.White, maxLines = 1, style = Otx.type.caption.copy(fontSize = 11.sp, lineHeight = 16.sp, fontWeight = FontWeight.Bold),
            )
        }
        Column {
            if (creator.name.isNotEmpty()) Text(creator.name, press, maxLines = 2, overflow = TextOverflow.Ellipsis, style = Otx.type.plain.copy(fontWeight = FontWeight.Medium).userText())
            if (creator.liveWith.isNotEmpty()) LiveWithRow(creator, ui)
            creator.follow?.let { FollowButton(it.platform, it.id, Modifier.padding(vertical = 5.dp)) }
        }
    }
}

/** The channels that stream together with this one. */
@Composable
private fun LiveWithRow(creator: Creator, ui: MediaUi) = WrapRow(8.dp, Modifier.padding(bottom = 6.dp), rowGap = 2.dp) {
    val style = Otx.type.plain.copy(fontSize = 13.sp, lineHeight = 17.sp)
    Text(creator.liveWithLabel, color = Otx.colors.textSecondary, style = style)
    for (channel in creator.liveWith) Row(
        if (channel.linked) Modifier.press { ui.call("media.openCollaborator") { put("id", channel.id) } } else Modifier,
        Arrangement.spacedBy(4.dp), Alignment.CenterVertically,
    ) {
        FtAvatar(channel.avatar, 18.dp)
        Text(channel.name, style = style.copy(fontWeight = FontWeight.Medium).userText())
    }
}

/** What yt-dlp knows about an episode, track or release. */
@Composable
internal fun MetadataCard(facts: MediaFacts) = PageCard {
    Text(facts.title, Modifier.padding(bottom = 12.dp).semantics { heading() }, style = Otx.type.rowTitle.copy(fontSize = 17.6.sp, lineHeight = 22.sp, fontWeight = FontWeight.Bold))
    BoxWithConstraints {
        val columns = maxOf(1, ((maxWidth + 24.dp) / 284.dp).toInt())
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (row in facts.rows.chunked(columns)) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(24.dp)) {
                for (fact in row) Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}) {
                    Text(fact.label, color = Otx.colors.textSecondary, style = Otx.type.plainSmall)
                    Text(fact.value, style = Otx.type.plain.userText())
                }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
internal fun Divider(modifier: Modifier = Modifier) = Spacer(modifier.fillMaxWidth().height(lineWidth(1.dp)).background(Otx.colors.divider))
