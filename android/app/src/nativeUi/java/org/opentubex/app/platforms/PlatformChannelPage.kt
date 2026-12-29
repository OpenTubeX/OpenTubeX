package org.opentubex.app.platforms

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import org.opentubex.app.browse.HeaderCards
import org.opentubex.app.browse.sectionGap
import org.opentubex.app.browse.showsSectionCards
import org.opentubex.app.core.t
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtLoadingPage
import org.opentubex.app.design.FtTabs
import org.opentubex.app.design.Otx
import org.opentubex.app.design.Tab
import org.opentubex.app.design.TabKeys
import org.opentubex.app.design.userText
import org.opentubex.app.items.EmptyMessage
import org.opentubex.app.items.ErrorMessage
import org.opentubex.app.items.FollowButton
import org.opentubex.app.items.ItemGrid
import org.opentubex.app.items.ItemGridDefaults
import org.opentubex.app.items.PageCard
import org.opentubex.app.items.act
import org.opentubex.app.items.cards.ItemImage
import org.opentubex.app.items.cards.WrapRow
import org.opentubex.app.items.coreId
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.items.rememberItemScroll
import org.opentubex.app.items.rememberPageSlice
import org.opentubex.app.model.EmptyState
import org.opentubex.app.model.PageInput
import org.opentubex.app.model.PlatformChannel
import org.opentubex.app.model.PlatformChannelPage
import org.opentubex.app.model.PlatformInput
import org.opentubex.app.model.PlatformName
import org.opentubex.app.shell.LocalNavigator
import org.opentubex.app.shell.pages.PageState

@Serializable
internal data class SelectTab(val page: String, val tab: String)

internal val EMPTY_TAB: EmptyState @Composable get() = EmptyState("box-archive", t("Platforms.Empty Tab"))

/** A channel of another site: who it is, and its videos, clips, tracks and playlists. */
@Composable
fun PlatformChannelPage(page: PageState) {
    val query = page.route.query
    val platform = query["platform"].orEmpty()
    val id = query["id"].orEmpty()
    val input = PlatformInput(page.coreId(), platform, id, query["tab"], incognito = page.isIncognito)
    // Another tab of the channel shows below the header, which stays.
    val state = rememberPageSlice<PlatformInput, PlatformChannelPage>("platform.channel", input, key = "$platform:$id")
    val channel = state?.channel
    val content = state?.content
    val list = rememberItemList(content?.list)
    PlatformPageState(page, channel?.name, channel?.avatar, isLoading = state == null || state.loading)
    val retry = { act("platform.channel.retry", PageInput(input.page)) }
    if (channel == null) return state?.error?.let { PlatformErrorPage(it, retry) } ?: PageCard { FtLoadingPage() }
    val scroll = rememberItemScroll(state.tab)
    val isSplit = showsSectionCards()
    HeaderCards(scroll) { top ->
        ItemGrid(scroll = scroll, contentPadding = ItemGridDefaults.contentPadding(top)) {
            item("header") {
                Column(Modifier.fillMaxWidth().padding(bottom = if (isSplit) 0.dp else 19.dp)) {
                    Header(channel, state.platform, state.website)
                    if (state.tabs.isNotEmpty()) FtTabs(
                        state.tabs.map { Tab(it.id, it.label, it.icon) }, state.tab,
                        { tab ->
                            act("platform.channel.selectTab", SelectTab(input.page, tab))
                            page.navigator.replace(page.route.withAll(mapOf("tab" to listOf(tab))))
                        },
                        Modifier.padding(top = 16.dp),
                        bleed = ItemGridDefaults.side, keys = TabKeys.ChooseBeside,
                    )
                }
            }
            if (isSplit) sectionGap("content", start = 10.dp)
            val error = content?.error
            if (error != null) item("error", "status") { ErrorMessage(error, retry, compact = list?.isEmpty == false) }
            if (error == null || list?.isEmpty == false) list(list, isLoading = content == null || content.loading) { EmptyMessage(EMPTY_TAB) }
        }
    }
}

@Composable
private fun Header(channel: PlatformChannel, platform: PlatformName?, website: String?) = Column(Modifier.fillMaxWidth()) {
    val navigator = LocalNavigator.current
    val corner = if (Otx.window.isNarrow) 0.dp else 12.dp * Otx.shapes.roundness
    channel.banner?.let { ItemImage(it, Modifier.bleed(16.dp * Otx.density).aspectRatio(6f).clip(RoundedCornerShape(topStart = corner, topEnd = corner))) }
    val identity = @Composable { modifier: Modifier ->
        Row(modifier, Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
            FtAvatar(channel.avatar, 72.dp)
            Column(Modifier.widthIn(min = 120.dp), Arrangement.spacedBy(4.dp)) {
                Text(channel.name, Modifier.semantics { heading() }, style = Otx.type.pageTitle.userText())
                PlatformFacts(platform, listOfNotNull(channel.followers))
            }
        }
    }
    val buttons = @Composable {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (channel.canFollow) FollowButton(channel.platform, channel.id)
            WebsiteButton(website, channel.url)
        }
    }
    val row = Modifier.fillMaxWidth().padding(top = 16.dp)
    // The buttons go below the name where there is no room beside it.
    if (Otx.window.isNarrow) WrapRow(16.dp, row, rowGap = 12.dp) {
        identity(Modifier)
        buttons()
    } else Row(row, Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
        identity(Modifier.weight(1f))
        buttons()
    }
    channel.description?.let { if (it.text.isNotBlank()) ClampedText(it, navigator::openLink, Modifier.padding(top = 12.dp), expands = false) }
}
