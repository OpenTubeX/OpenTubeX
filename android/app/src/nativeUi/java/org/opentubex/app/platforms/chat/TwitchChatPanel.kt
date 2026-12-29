package org.opentubex.app.platforms.chat

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.serialization.json.put
import org.opentubex.app.core.Settings
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.ControlFillScope
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtLoadingPage
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.FtSwitch
import org.opentubex.app.design.Otx
import org.opentubex.app.design.SelectionContainer
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.press
import org.opentubex.app.design.userText
import org.opentubex.app.items.ActiveTabNavigator
import org.opentubex.app.items.cards.pressLink
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.items.showSheet
import org.opentubex.app.platforms.media.ChatName
import org.opentubex.app.platforms.media.Divider
import org.opentubex.app.platforms.media.MediaLink
import org.opentubex.app.platforms.media.MediaUi
import org.opentubex.app.platforms.media.rememberMediaSlice
import org.opentubex.app.player.WatchHandle
import org.opentubex.app.watch.PanelAction
import org.opentubex.app.watch.PanelHeader
import org.opentubex.app.watch.PanelPlace
import org.opentubex.app.watch.rememberChatFollow

/** The height of the chat beside the media until the user drags it to another one, and the least one. */
private val DEFAULT_HEIGHT = 500.dp
private val MIN_HEIGHT = 240.dp

/**
 * The chat of a Twitch stream, or its replay beside a recording: messages with
 * emotes, threads, viewers and channel points, and the message box of a
 * signed-in account.
 *
 * @param name shows until the chat has opened
 */
@Composable
internal fun TwitchChatPanel(ui: MediaUi, name: ChatName?, place: PanelPlace, onClose: () -> Unit) = Column {
    // In a card it has a height of its own, which the user can drag.
    val canResize = place == PanelPlace.Card
    val state = rememberMediaSlice<ChatState>(ui, "twitchChat.state")
    var dragged by remember { mutableFloatStateOf(0f) }
    val density = LocalDensity.current
    val base = state?.panelHeight?.dp ?: DEFAULT_HEIGHT
    val height = (base + with(density) { dragged.toDp() }).coerceAtLeast(MIN_HEIGHT)
    val shown by rememberUpdatedState(height)
    Column(if (canResize) Modifier.height(height) else Modifier.weight(1f)) {
        val title = state?.title ?: name?.title.orEmpty()
        if (place != PanelPlace.Dock) PanelHeader(
            title, "message", place, onClose, closeLabel = state?.closeLabel ?: t("Close"), isRoomy = true,
            actions = if (state == null) emptyList() else listOf(PanelAction("sliders", t("Video.Live Chat Settings")) { showChatSettings(state.settings) }),
        )
        if (state == null) FtLoadingPage(Modifier.weight(1f)) else ChatContent(state, ui)
    }
    if (canResize) Box(
        Modifier.fillMaxWidth().height(16.dp).pointerInput(ui) {
            detectVerticalDragGestures(
                onDragEnd = {
                    ui.call("twitchChat.resize") { put("height", shown.value.toInt()) }
                    dragged = 0f
                },
            ) { _, amount -> dragged += amount }
        },
        Alignment.Center,
    ) { Box(Modifier.size(32.dp, 4.dp).background(Otx.colors.textTertiary, RoundedCornerShape(2.dp))) }
}

/** The chat for the panel beside a video that fills the window, which has a header of its own. */
@Composable
fun DockedTwitchChat(handle: WatchHandle) {
    val ui = rememberDockedUi(handle)
    if (ui == null) FtLoadingPage() else TwitchChatPanel(ui, null, PanelPlace.Dock, {})
}

/** The button that opens the settings of the chat, for the header of that panel. */
@Composable
fun TwitchChatSettingsButton(handle: WatchHandle) {
    val state = rememberDockedUi(handle)?.let { rememberMediaSlice<ChatState>(it, "twitchChat.state") } ?: return
    FtIconButton("sliders", t("Video.Live Chat Settings"), { showChatSettings(state.settings) })
}

@Composable
private fun rememberDockedUi(handle: WatchHandle): MediaUi? {
    val sessionId = handle.sessionId.collectAsStateWithLifecycle().value ?: return null
    val items = rememberItemActions(ActiveTabNavigator)
    return remember(sessionId, items) { MediaUi(sessionId, items) }
}

@Composable
private fun ColumnScope.ChatContent(state: ChatState, ui: MediaUi) {
    val feed = remember(ui) { ChatFeed(ui.sessionId) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(ui, lifecycle) { lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { feed.run() } }
    val focusManager = LocalFocusManager.current
    val actions = remember(ui, state.account != null) {
        ChatRowActions(
            openUser = { user ->
                // The card takes the place of the messages, which the keyboard leaves little of.
                focusManager.clearFocus()
                if (user.login.isNotEmpty()) ui.call("twitchChat.openUser") { put("login", user.login); put("name", user.name); put("color", user.color) }
            },
            openThread = { message -> ui.call("twitchChat.openThread") { put("id", message.id) } },
            reply = if (state.account == null) null else { message -> ui.call("twitchChat.reply") { put("id", message.id) } },
            reveal = { id -> feed.revealed[id] = Unit },
            select = { id -> ui.call("twitchChat.select") { put("id", id) } },
            translate = { id -> ui.call("twitchChat.translate") { put("id", id) } },
            openLink = ui.navigator::openLink,
        )
    }
    if (state.shared.isNotEmpty()) SharedChat(state.shared, ui)
    Box(Modifier.weight(1f).fillMaxWidth()) {
        when {
            state.rewards?.open == true -> RewardsPanel(ui, state.emotesRevision)
            state.showsUser -> UserPanel(ui, feed, actions, state)
            state.thread != null -> ThreadPanel(state.thread, ui, feed, actions, state)
            state.status != null -> FtStatusMessage(state.status.text, Modifier.align(Alignment.Center).padding(16.dp), state.status.icon)
            else -> MessageList(ui, feed, actions, state)
        }
    }
    ChatComposer(state, ui)
}

/** The messages, which follow the newest one until the user scrolls up. */
@Composable
private fun BoxScope.MessageList(ui: MediaUi, feed: ChatFeed, actions: ChatRowActions, state: ChatState) {
    val list = rememberLazyListState()
    val messages = feed.messages
    val follow = rememberChatFollow(list, messages.size, messages.lastOrNull()?.id)
    LaunchedEffect(ui, follow.isFollowing) { ui.call("twitchChat.follow") { put("following", follow.isFollowing) } }
    ChatRows(messages, list, feed, actions, state, onHoldBar = follow::holdBar)
    AnimatedVisibility(follow.offersReturn, Modifier.align(Alignment.BottomCenter).padding(bottom = 16.dp)) {
        val label = t("Video.Scroll to Bottom")
        ControlFillScope {
            Box(
                Modifier
                    .size(40.dp)
                    .shadow(4.dp, CircleShape)
                    .background(Otx.colors.accent, CircleShape)
                    .press(label, onClick = follow::returnToEnd)
                    .semantics { contentDescription = label },
                Alignment.Center,
            ) { FtIcon("arrow-down", null, Modifier.size(20.dp), Otx.colors.onAccent) }
        }
    }
}

private val ROWS_PADDING = PaddingValues(start = 16.dp, top = 4.dp, end = 16.dp, bottom = 16.dp)

@Composable
private fun ChatRows(
    messages: List<ChatMessage>, list: LazyListState, feed: ChatFeed, actions: ChatRowActions, state: ChatState, threadId: String? = null, header: String? = null, onHoldBar: (Boolean) -> Unit = {},
) =
    SelectionContainer {
        LazyColumn(Modifier.fillMaxSize().ftScrollbar(list, onHold = onHoldBar), list, ROWS_PADDING) {
            if (header != null) item("header") { Text(header, Modifier.padding(vertical = 6.dp), Otx.colors.textSecondary, style = Otx.type.caption.copy(fontStyle = FontStyle.Italic)) }
            items(messages, ChatMessage::id, { if (it.notice != null) "notice" else "message" }) { message ->
                ChatRow(message, actions, message.id in feed.revealed, state.translations[message.id].takeIf { state.canTranslate }, state.active, threadId)
            }
        }
    }

/** The channels that share their chat with this one. */
@Composable
private fun SharedChat(channels: List<SharedChannel>, ui: MediaUi) {
    var isOpen by rememberSaveable { mutableStateOf(false) }
    val style = Otx.type.supporting.copy(fontSize = 13.sp)
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
        Row(Modifier.fillMaxWidth().press { isOpen = !isOpen }.padding(vertical = 6.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            FtIcon("comments", null, Modifier.size(15.dp), Otx.colors.textSecondary)
            Text(t("Twitch Chat.Shared Chat"), color = Otx.colors.textSecondary, style = style.copy(fontWeight = FontWeight.SemiBold))
            Row(Modifier.weight(1f), Arrangement.spacedBy((-6).dp)) { for (channel in channels.take(8)) FtAvatar(channel.avatar, 20.dp) }
            FtIcon("angle-down", null, Modifier.size(14.dp).rotate(if (isOpen) 180f else 0f), Otx.colors.textSecondary)
        }
        AnimatedVisibility(isOpen) {
            Column(Modifier.padding(bottom = 8.dp), Arrangement.spacedBy(6.dp)) {
                for (channel in channels) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                    FtAvatar(channel.avatar, 20.dp)
                    val link = MediaLink(channel.route, channel.url)
                    Text(
                        channel.name, Modifier.weight(1f).pressLink(link.target(channel.name, channel.avatar)) { ui.open(link, channel.name, channel.avatar) },
                        maxLines = 1, overflow = TextOverflow.Ellipsis, style = style.copy(fontWeight = FontWeight.SemiBold).userText(),
                    )
                    channel.viewers?.let {
                        FtIcon("users", null, Modifier.size(13.dp), Otx.colors.textSecondary)
                        Text(it, color = Otx.colors.textSecondary, style = style)
                    }
                }
            }
        }
        Divider()
    }
}

/** What people answered to each other. It takes the place of the messages. */
@Composable
private fun ThreadPanel(thread: ChatThread, ui: MediaUi, feed: ChatFeed, actions: ChatRowActions, state: ChatState) = Column(Modifier.fillMaxSize()) {
    BackHeader(t("Twitch Chat.Thread")) { ui.call("twitchChat.closeThread") }
    val list = rememberLazyListState()
    LaunchedEffect(thread.id, thread.messages.size) {
        val isAtEnd = !list.canScrollForward
        if (isAtEnd || list.layoutInfo.totalItemsCount == 0) list.scrollToItem(thread.messages.size)
    }
    ChatRows(thread.messages, list, feed, actions, state, thread.id, if (thread.missingStart) t("Twitch Chat.Thread Start Missing") else null)
}

/** The title of something that shows in place of the messages, and leads back to them. */
@Composable
internal fun BackHeader(title: String, end: @Composable () -> Unit = {}, onBack: () -> Unit) {
    androidx.activity.compose.BackHandler(onBack = onBack)
    Row(Modifier.fillMaxWidth().heightIn(min = 44.dp).padding(start = 4.dp, end = 16.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
        FtIconButton("arrow-left", t("Back"), onBack, size = 40.dp, iconSize = 20.dp)
        Text(title, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.label.copy(fontWeight = FontWeight.SemiBold).userText())
        end()
    }
    Divider()
}

/** Everything that the chat can show besides its text. The emote services are off by default, as each learns the user's address. */
private fun showChatSettings(settings: List<ChatSetting>) {
    showSheet(t("Video.Live Chat Settings")) {
        Column(Modifier.padding(horizontal = 18.dp)) {
            settings.forEachIndexed { index, setting ->
                if (setting.isEmotes && settings.getOrNull(index - 1)?.isEmotes == false) Divider(Modifier.padding(vertical = 8.dp))
                val isOn by rememberSetting(setting.id, setting.on)
                FtSwitch(setting.label, isOn, { Settings.update(setting.id, it) }, Modifier.fillMaxWidth(), trailing = true)
            }
        }
    }
}
