package org.opentubex.app.platforms.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateSetOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.put
import org.opentubex.app.core.Core
import org.opentubex.app.core.t
import org.opentubex.app.design.FieldVariant
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtLoadingPage
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.FtTextField
import org.opentubex.app.design.Otx
import org.opentubex.app.design.Tone
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.scrollsWithBar
import org.opentubex.app.design.tabular
import org.opentubex.app.design.userText
import org.opentubex.app.items.cards.WrapRow
import org.opentubex.app.platforms.media.MediaLink
import org.opentubex.app.platforms.media.MediaUi
import org.opentubex.app.platforms.media.rememberMediaSlice
import org.opentubex.app.design.press

private const val PAGE = 100
private const val RETRY_MS = 3_000L

/**
 * A searchable grid of emotes in sections, which can be thousands, so the parts
 * on screen load as they are needed.
 *
 * @param revision changes when other emotes loaded
 * @param forReward lists those that the chosen reward unlocks
 */
@Composable
internal fun EmotePicker(ui: MediaUi, revision: Int, modifier: Modifier = Modifier, forReward: Boolean = false, onPick: (ChatEmote) -> Unit) {
    var query by remember { mutableStateOf("") }
    var count by remember { mutableIntStateOf(0) }
    val pages = remember { mutableStateMapOf<Int, List<EmoteEntry>>() }
    // Those that did not load twice. They load again once they come back into view.
    val failed = remember { mutableStateSetOf<Int>() }
    // Nothing of this search loaded, which a message already told.
    var hasFailed by remember { mutableStateOf(false) }
    suspend fun load(page: Int): Boolean {
        val loaded = ui.callRaw("twitchChat.emotes") { put("query", query); put("offset", page * PAGE); put("limit", PAGE); put("forReward", forReward) } ?: return false
        val result = Core.json.decodeFromJsonElement<EmotePage>(loaded)
        count = result.count
        pages[page] = result.items
        return true
    }
    val grid = rememberLazyGridState()
    fun visiblePages() = grid.layoutInfo.visibleItemsInfo.map { it.index / PAGE }.distinct()
    LaunchedEffect(grid) { snapshotFlow { visiblePages() }.collect { visible -> failed.retainAll(visible.toSet()) } }
    LaunchedEffect(ui, query, revision) {
        failed.clear()
        hasFailed = false
        val isLoaded = load(0) || run {
            delay(RETRY_MS)
            load(0)
        }
        // What was loaded before is of another search or of fewer emotes.
        if (isLoaded) pages.keys.retainAll(setOf(0)) else {
            pages.clear()
            count = 0
            hasFailed = true
        }
        // Not from the entries themselves, as each one on screen would load the page that they share.
        snapshotFlow { visiblePages().find { it !in pages && it !in failed } }.filterNotNull().collect { page ->
            if (load(page)) return@collect
            delay(RETRY_MS)
            // One that left the view meanwhile loads again when it is back anyway.
            if (!load(page) && page in visiblePages()) failed += page
        }
    }
    Column(modifier) {
        FtTextField(query, { query = it }, t("Emote Picker.Search Emotes"), Modifier.fillMaxWidth(), FieldVariant.Rounded, icon = "magnifying-glass", clearable = true)
        if (count == 0 && query.isNotBlank() && !hasFailed) return@Column Text(t("Emote Picker.No Emotes Found"), Modifier.padding(16.dp), Otx.colors.textSecondary, style = Otx.type.supporting)
        // Pages of an old and a new search can be there together, and both can have the same emote.
        LazyVerticalGrid(GridCells.Adaptive(44.dp), Modifier.padding(top = 6.dp), grid) {
            items(count, { pages[it / PAGE]?.getOrNull(it % PAGE)?.let { entry -> "${it / PAGE}:${entry.key}" } ?: it }, { index -> GridItemSpan(if (pages[index / PAGE]?.getOrNull(index % PAGE)?.title != null) maxLineSpan else 1) }) { index ->
                val entry = pages[index / PAGE]?.getOrNull(index % PAGE)
                val emote = entry?.emote
                when {
                    entry?.title != null -> Text(entry.title, Modifier.padding(top = 6.dp, bottom = 2.dp), Otx.colors.textSecondary, style = Otx.type.captionStrong.userText())
                    emote == null -> Box(Modifier.size(44.dp))
                    else -> Box(
                        Modifier.size(44.dp).clip(Otx.shapes.small).then(if (emote.locked) Modifier else Modifier.press { onPick(emote) }).semantics { contentDescription = emote.label }.padding(6.dp),
                        Alignment.Center,
                    ) {
                        ChatImage(emote.image, null, Modifier.fillMaxSize().alpha(if (emote.locked) 0.4f else 1f))
                        if (emote.locked) FtIcon("lock", null, Modifier.align(Alignment.BottomEnd).size(12.dp))
                    }
                }
            }
        }
    }
}

/** Who a viewer is, and what they wrote in this chat. It takes the place of the messages. */
@Composable
internal fun UserPanel(ui: MediaUi, feed: ChatFeed, actions: ChatRowActions, state: ChatState) = Column(Modifier.fillMaxSize()) {
    val card = rememberMediaSlice<UserCard>(ui, "twitchChat.user") ?: return@Column FtLoadingPage()
    BackHeader(card.name) { ui.call("twitchChat.closeUser") }
    val list = rememberLazyListState()
    LaunchedEffect(card.login) { list.scrollToItem(0) }
    LazyColumn(Modifier.fillMaxSize().ftScrollbar(list), list, androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp, vertical = 12.dp)) {
        item("user") {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    FtAvatar(card.avatar, 40.dp)
                    Column {
                        Text(card.name, color = chatColor(card.color) ?: Otx.colors.text, style = Otx.type.rowTitle.userText())
                        if (card.showsLogin) Text(card.login, color = Otx.colors.textSecondary, style = Otx.type.supporting)
                    }
                }
                if (card.badges.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { for (badge in card.badges) ChatImage(badge.url, badge.title, Modifier.size(22.dp)) }
                for (fact in card.facts) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    FtIcon(fact.icon, null, Modifier.size(15.dp), Otx.colors.textSecondary)
                    Text(fact.text, color = Otx.colors.textSecondary, style = Otx.type.supporting)
                }
                WrapRow(8.dp, rowGap = 8.dp) {
                    if (card.canMention) FtButton(t("Twitch Chat.Mention"), { ui.call("twitchChat.mention") }, icon = "comment")
                    val link = MediaLink(card.route, card.url)
                    FtButton(t("Twitch Chat.Open Channel"), { ui.open(link, card.name, card.avatar) }, icon = "circle-user", onLongClick = { ui.items.openLinkMenu(link.target(card.name, card.avatar)) })
                }
                Text(t("Twitch Chat.Messages In This Chat"), Modifier.padding(top = 4.dp), style = Otx.type.label.copy(fontWeight = FontWeight.SemiBold))
                if (card.messages.isEmpty()) Text(card.empty, color = Otx.colors.textSecondary, style = Otx.type.supporting)
            }
        }
        items(card.messages, ChatMessage::id) { message -> ChatRow(message, actions, message.id in feed.revealed, state.translations[message.id], state.active) }
    }
}

/** The account's channel points and what they buy. It takes the place of the messages. */
@Composable
internal fun RewardsPanel(ui: MediaUi, emotesRevision: Int) = Column(Modifier.fillMaxSize()) {
    val state = rememberMediaSlice<Rewards>(ui, "twitchChat.rewards") ?: return@Column FtLoadingPage()
    BackHeader(state.title, end = { state.balance?.let { Points(it, state.pointsImage, state.balanceLabel) } }) { ui.call("twitchChat.rewardBack") }
    val selected = state.selected
    if (selected != null) return@Column SelectedReward(selected, ui, emotesRevision)
    if (state.error != null) FtStatusMessage(state.error, Modifier.padding(16.dp), isError = true, compact = true)
    if (state.empty != null) FtStatusMessage(state.empty, Modifier.padding(16.dp), "coins")
    val list = rememberLazyListState()
    LazyColumn(Modifier.ftScrollbar(list), list, androidx.compose.foundation.layout.PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        items(state.rewards, { "${it.type}:${it.id}" }) { reward ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .clip(Otx.shapes.medium)
                    .then(if (reward.enabled) Modifier.press { ui.call("twitchChat.selectReward") { put("id", reward.id); put("type", reward.type) } } else Modifier.alpha(0.6f))
                    .padding(8.dp),
                Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
            ) {
                Box(Modifier.size(40.dp).background(chatColor(reward.color) ?: Otx.colors.cardInset, Otx.shapes.small), Alignment.Center) {
                    if (reward.image != null) ChatImage(reward.image, null, Modifier.size(28.dp)) else FtIcon("coins", null, Modifier.size(22.dp))
                }
                Column(Modifier.weight(1f)) {
                    Text(reward.title, maxLines = 2, overflow = TextOverflow.Ellipsis, style = Otx.type.label.userText())
                    reward.status?.let { Text(it, color = Otx.colors.textSecondary, style = Otx.type.caption) }
                }
                Points(reward.cost, state.pointsImage)
            }
        }
    }
}

@Composable
private fun Points(count: String, image: String?, label: String? = null) = Row(
    if (label == null) Modifier else Modifier.semantics(mergeDescendants = true) { contentDescription = label }, Arrangement.spacedBy(5.dp), Alignment.CenterVertically,
) {
    if (image != null) ChatImage(image, null, Modifier.size(16.dp)) else FtIcon("coins", null, Modifier.size(15.dp))
    Text(count, style = Otx.type.label.tabular())
}

@Composable
private fun SelectedReward(reward: SelectedReward, ui: MediaUi, emotesRevision: Int) {
    if (reward.picksEmote) return EmotePicker(ui, emotesRevision, Modifier.fillMaxSize().padding(12.dp), forReward = true) { emote -> ui.call("twitchChat.chooseRewardEmote") { put("id", emote.id) } }
    var text by remember { mutableStateOf(reward.text) }
    Column(Modifier.fillMaxSize().scrollsWithBar().padding(16.dp), Arrangement.spacedBy(12.dp)) {
        reward.prompt?.let { Text(it, style = Otx.type.body.userText()) }
        if (reward.needsText) FtTextField(
            text,
            {
                text = it
                ui.call("twitchChat.setRewardText") { put("text", it) }
            },
            t("Twitch Account.Reward Message"), Modifier.fillMaxWidth().heightIn(min = 80.dp), minLines = 2, maxLength = 500, enabled = !reward.redeeming,
        )
        reward.emote?.let { emote ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                ChatImage(emote.image, null, Modifier.size(56.dp))
                Text(emote.name, style = Otx.type.label)
            }
        }
        reward.error?.let { FtStatusMessage(it, isError = true, compact = true) }
        FtButton(reward.redeemLabel, { ui.call("twitchChat.redeem") }, icon = "coins", tone = Tone.Primary, enabled = reward.canRedeem)
    }
}
