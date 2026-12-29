package org.opentubex.app.browse

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.t
import org.opentubex.app.core.tCount
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.Otx
import org.opentubex.app.design.Tone
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.userText
import org.opentubex.app.items.SubscribeButton
import org.opentubex.app.items.act
import org.opentubex.app.items.cards.pressLink
import org.opentubex.app.items.pageLink
import org.opentubex.app.model.ChannelRefreshError

private const val COLLAPSED_ROWS = 3

@Serializable
private data class FailedFeeds(val feeds: List<String>, val channelIds: List<String>? = null)

@Serializable
private data class FailedChannel(val id: String, val name: String)

/** The channels that could not be refreshed, with what the user can do about each. */
@Composable
internal fun ChannelErrors(errors: List<ChannelRefreshError>, isRefreshing: Boolean, modifier: Modifier = Modifier) {
    var isExpanded by rememberSaveable { mutableStateOf(false) }
    val feeds = errors.flatMap(ChannelRefreshError::feeds).distinct()
    Column(modifier.fillMaxWidth().problemBox(0.05f).padding(start = 14.dp, top = 4.dp, end = 8.dp, bottom = 8.dp), Arrangement.spacedBy(4.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            FtIcon("triangle-exclamation", null, Modifier.size(20.dp), Otx.colors.destructive)
            Text(
                tCount("Subscriptions.Channel Errors.Summary", errors.size.toLong()),
                Modifier.weight(1f).padding(vertical = 6.dp).semantics { liveRegion = LiveRegionMode.Polite }, style = Otx.type.body,
            )
            if (errors.count { !it.missing } > 1) {
                Tight(28.dp) { FtIconButton("arrows-rotate", t("Subscriptions.Channel Errors.Retry All"), { act("feeds.errors.retry", FailedFeeds(feeds)) }, size = 28.dp, iconSize = 19.2.dp, enabled = !isRefreshing) }
            }
            Tight(28.dp) { FtIconButton("copy", t("Subscriptions.Copy Error Details"), { act("feeds.errors.copy", FailedFeeds(feeds)) }, size = 28.dp, iconSize = 19.2.dp) }
            Tight(28.dp) { FtIconButton("xmark", t("Close"), { act("feeds.errors.dismiss", FailedFeeds(feeds)) }, size = 28.dp, iconSize = 19.2.dp) }
        }
        Column(Modifier.padding(end = 6.dp), Arrangement.spacedBy(8.dp)) { for (error in if (isExpanded) errors else errors.take(COLLAPSED_ROWS)) ErrorRow(error, isRefreshing) }
        if (errors.size > COLLAPSED_ROWS) {
            FtButton(
                t(if (isExpanded) "Subscriptions.Channel Errors.Show Fewer" else "Subscriptions.Channel Errors.Show All"), { isExpanded = !isExpanded },
                Modifier.align(Alignment.CenterHorizontally), icon = if (isExpanded) "angle-up" else "angle-down", variant = ButtonVariant.Text,
            )
        }
    }
}

@Composable
private fun ErrorRow(error: ChannelRefreshError, isRefreshing: Boolean) = Column {
    Spacer(Modifier.fillMaxWidth().height(lineWidth(1.dp)).background(Otx.colors.destructive.copy(alpha = 0.2f)))
    BoxWithConstraints(Modifier.padding(top = 8.dp)) {
        val details = @Composable { modifier: Modifier ->
            Column(modifier) {
                Row(
                    Modifier.pressLink(pageLink("/channel/${error.id}", error.name, error.thumbnail)),
                    Arrangement.spacedBy(12.dp),
                    Alignment.CenterVertically,
                ) {
                    FtAvatar(error.thumbnail, 24.dp)
                    Text(error.name, style = Otx.type.body.copy(fontWeight = FontWeight.SemiBold).userText())
                }
                Text(error.reasons.joinToString("\n"), Modifier.padding(start = 36.dp), Otx.colors.textSecondary, style = Otx.type.supporting)
            }
        }
        val actions = @Composable {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                if (error.missing) {
                    SubscribeButton(error.id, error.name, thumbnail = error.thumbnail, isAlone = true)
                } else {
                    val retry = t("User Playlists.SinglePlaylistView.Retry")
                    FtButton(retry, { act("feeds.errors.retry", FailedFeeds(error.feeds, listOf(error.id))) }, Modifier.semantics { contentDescription = "$retry ${error.name}" }, icon = "arrows-rotate", tone = Tone.Primary, enabled = !isRefreshing)
                }
                val hide = t("Subscriptions.Channel Errors.Hide Errors")
                FtButton(hide, { act("feeds.errors.hide", FailedChannel(error.id, error.name)) }, Modifier.semantics { contentDescription = "$hide ${error.name}" }, icon = "eye-slash", variant = ButtonVariant.Text, tone = Tone.Primary)
            }
        }
        if (maxWidth < 480.dp) Column(verticalArrangement = Arrangement.spacedBy(4.dp)) { details(Modifier); actions() }
        else Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) { details(Modifier.weight(1f)); actions() }
    }
}

/** One line about feeds that could not be refreshed, which stays closed until others fail. */
@Composable
internal fun ErrorBanner(message: String, modifier: Modifier = Modifier, onClose: () -> Unit) =
    Row(modifier.fillMaxWidth().problemBox(0.1f).padding(start = 14.dp, top = 4.dp, end = 4.dp, bottom = 4.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        FtIcon("triangle-exclamation", null, Modifier.size(20.dp), Otx.colors.destructive)
        Text(message, Modifier.weight(1f).padding(vertical = 6.dp).semantics { liveRegion = LiveRegionMode.Polite }, style = Otx.type.body)
        Tight(28.dp) { FtIconButton("xmark", t("Close"), onClose, size = 28.dp, iconSize = 19.2.dp) }
    }

@Composable
private fun Modifier.problemBox(tint: Float): Modifier {
    val colors = Otx.colors
    return this
        .background(colors.destructive.copy(alpha = tint).compositeOver(colors.card), Otx.shapes.medium)
        .border(lineWidth(1.dp), colors.destructive.copy(alpha = 0.35f), Otx.shapes.medium)
        .padding(1.dp)
}
