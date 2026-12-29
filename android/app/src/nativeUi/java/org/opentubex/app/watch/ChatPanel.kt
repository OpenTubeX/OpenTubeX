package org.opentubex.app.watch

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import coil3.compose.AsyncImage
import java.util.UUID
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.put
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.CoreTransport
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.ControlFillScope
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.IconButtonVariant
import org.opentubex.app.design.Otx
import org.opentubex.app.design.RoundRipple
import org.opentubex.app.design.SelectionContainer
import org.opentubex.app.design.ShimmerHost
import org.opentubex.app.design.SkeletonLine
import org.opentubex.app.design.Tone
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.linkStyles
import org.opentubex.app.design.parseHexColor
import org.opentubex.app.design.readableText
import org.opentubex.app.design.shimmer
import org.opentubex.app.design.tabular
import org.opentubex.app.design.userText
import org.opentubex.app.items.LinkTarget
import org.opentubex.app.items.cards.LinkedText
import org.opentubex.app.items.cards.clickableLink
import org.opentubex.app.items.cards.pressLink
import org.opentubex.app.items.pageLink
import org.opentubex.app.shell.MenuEntry
import org.opentubex.app.shell.overlays.ShellOverlays

@Serializable
private data class ChatState(
    val title: String = "",
    val isReplay: Boolean = false,
    val loading: Boolean = true,
    val error: ChatError? = null,
    val watching: String? = null,
    val canFilter: Boolean = false,
    /** `TOP_CHAT` or `LIVE_CHAT` */
    val filter: String = "TOP_CHAT",
    val showsTimestamps: Boolean = false,
    val translates: Boolean = false,
    val translatesAutomatically: Boolean = false,
    val popoutUrl: String? = null,
    val superChats: List<ChatMessage> = emptyList(),
    val active: ActiveMessage? = null,
)

@Serializable
private data class ChatError(val message: String = "", val canEnable: Boolean = false, val canRetry: Boolean = false)

/** [status] is `loading` or `shown`. */
@Serializable
private data class ChatTranslation(val status: String = "", val text: String? = null)

@Serializable
private data class ActiveMessage(val id: String, val translatable: Boolean = false, val label: String = "")

@Immutable
@Serializable
private data class ChatMessage(
    val id: String,
    val time: String? = null,
    val author: ChatAuthor = ChatAuthor(),
    val badge: ChatBadge? = null,
    val text: List<Span> = emptyList(),
    val deleted: Boolean = false,
    /** What a removed message said, once the user wants to know. */
    val original: List<Span>? = null,
    val superChat: SuperChat? = null,
    val translatable: Boolean = false,
    val translation: ChatTranslation? = null,
)

@Immutable
@Serializable
private data class ChatAuthor(
    val id: String = "",
    val name: String = "",
    val thumbnail: String? = null,
    val isOwner: Boolean = false,
    val isModerator: Boolean = false,
    val isVerified: Boolean = false,
    val isMember: Boolean = false,
)

@Immutable
@Serializable
private data class ChatBadge(val url: String, val label: String = "")

@Immutable
@Serializable
private data class SuperChat(val amount: String = "", val color: String = "")

/** @param reader names the panel, as one beside a fullscreen video shows the same chat as the page behind it */
@Serializable
private data class ChatReader(val sessionId: String, val reader: String)

@Serializable
private data class OpenedChat(val revision: Int = 0, val messages: List<ChatMessage> = emptyList())

@Serializable
private data class ChatChange(
    val sessionId: String,
    val revision: Int = 0,
    val add: List<ChatMessage> = emptyList(),
    val remove: List<String> = emptyList(),
    val update: List<ChatMessage> = emptyList(),
)

/** The messages of a chat, which the core sends as changes to the list it already sent. */
@Stable
private class ChatMessages(sessionId: String) {
    private val input = ChatReader(sessionId, UUID.randomUUID().toString())
    val list = mutableStateListOf<ChatMessage>()

    /** Follows the chat until the caller is gone. */
    suspend fun follow() = coroutineScope {
        val changes = Channel<ChatChange>(Channel.UNLIMITED)
        // Listens before it opens, so that no change gets lost in between.
        launch(Dispatchers.Default, CoroutineStart.UNDISPATCHED) {
            CoreTransport.events.filter { it.name == "chat.changes" }.collect { event ->
                val change = Core.json.decodeFromJsonElement<ChatChange>(event.data)
                if (change.sessionId == input.sessionId) changes.send(change)
            }
        }
        try {
            var revision = open()
            for (change in changes) {
                if (change.revision <= revision) continue
                revision = if (change.revision == revision + 1) change.revision.also { apply(change) } else open()
            }
        } finally {
            Core.launch("chat.close", input)
        }
    }

    private suspend fun open(): Int {
        val opened = Core.call<ChatReader, OpenedChat>("chat.open", input)
        list.clear()
        list.addAll(opened.messages.distinctBy(ChatMessage::id))
        return opened.revision
    }

    private fun apply(change: ChatChange) {
        if (change.remove.isNotEmpty()) change.remove.toSet().let { gone -> list.removeAll { it.id in gone } }
        for (message in change.update) list.indexOfFirst { it.id == message.id }.let { if (it >= 0) list[it] = message }
        val known = list.mapTo(HashSet(), ChatMessage::id)
        list.addAll(change.add.filter { known.add(it.id) })
    }
}

/** The chat of a stream, or its replay, which follows the video. */
@Composable
internal fun ChatPanel(ui: WatchUi, place: PanelPlace, onClose: () -> Unit, modifier: Modifier = Modifier) {
    val state = rememberWatchSlice<ChatState>(ui, "chat.state")
    Column(modifier) {
        PanelHeader(
            state?.title ?: t(if (ui.state?.panels?.chatIsReplay == true) "Video.Live Chat Replay" else "Video.Live Chat"), "message", place, onClose, detail = state?.watching, isRoomy = true,
            actions = if (state == null) emptyList() else buildList {
                add(PanelAction("sliders", t("Video.Live Chat Settings")) { showSettings(state, ui.state?.offline == true) })
                state.popoutUrl?.let { url -> add(PanelAction("arrow-up-right-from-square", t("Video.Popout Live Chat"), onLongClick = { ui.items.openLinkMenu(LinkTarget(url, t("Video.Popout Live Chat"))) }) { Core.launch("shell.openExternalLink", mapOf("url" to url)) }) }
            },
        )
        val session = ui.sessionId
        if (state == null || session == null || state.loading) return@Column ChatSkeleton()
        val error = state.error
        if (error != null) return@Column Box(Modifier.weight(1f).fillMaxWidth(), Alignment.Center) {
            FtStatusMessage(error.message, Modifier.padding(16.dp), icon = if (error.canRetry) "circle-exclamation" else "comment-exclamation", isError = error.canRetry, compact = true, actions = if (!error.canEnable) null else ({
                FtButton(t("Video.Enable Live Chat"), { ui.run("chat.enable") }, icon = "message", variant = ButtonVariant.Filled, tone = Tone.Primary)
            }))
        }
        val messages = remember(session, ui.video?.videoId) { ChatMessages(session) }
        val lifecycle = LocalLifecycleOwner.current.lifecycle
        LaunchedEffect(messages, lifecycle) {
            lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
                try {
                    messages.follow()
                } catch (closed: CoreException) {
                    // The panel or the page closed meanwhile.
                }
            }
        }
        var picked by remember { mutableStateOf<ChatMessage?>(null) }
        // Its translation can come while it is open. One that left the strip stays until the user closes it.
        val opened = picked?.let { known -> state.superChats.find { it.id == known.id } ?: known }
        if (state.superChats.isNotEmpty()) SuperChats(state.superChats) { picked = if (picked?.id == it.id) null else it }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            if (messages.list.isEmpty()) FtStatusMessage(
                t(if (state.isReplay) "Video.Live chat replay is enabled. Chat messages will appear here as the video plays." else "Video.Live chat is enabled. Chat messages will appear here once sent."),
                Modifier.align(Alignment.Center).padding(16.dp), icon = "comment", compact = true,
            )
            else MessageList(ui, state, messages.list)
            if (opened != null) {
                Box(Modifier.fillMaxSize().clickable(role = Role.Button, onClickLabel = t("Close")) { picked = null }.background(Color.Black.copy(alpha = 0.32f)).padding(8.dp)) {
                    Box(Modifier.verticalScroll(rememberScrollState())) { Message(ui, opened, state.showsTimestamps, active = null, onTap = {}) }
                }
            }
        }
    }
}

private fun showSettings(state: ChatState, isOffline: Boolean) = ShellOverlays.menu(
    t("Video.Live Chat Settings"),
    buildList {
        add(MenuEntry(t("Video.Show Live Chat Timestamps"), "clock", checked = state.showsTimestamps) { Settings.update("showLiveChatTimestamps", !state.showsTimestamps) })
        if (state.translates) add(MenuEntry(t("Video.Translate Chat Automatically"), "language", checked = state.translatesAutomatically) { Settings.update("autoTranslateLiveChat", !state.translatesAutomatically) })
        if (state.canFilter) for ((index, filter) in listOf("TOP_CHAT" to "Video.Top Chat", "LIVE_CHAT" to "Video.All Messages").withIndex()) {
            add(MenuEntry(t(filter.second), if (index == 0) "fire" else "comments", enabled = !isOffline, checked = state.filter == filter.first, startsGroup = index == 0) { Settings.update("liveChatFilter", filter.first) })
        }
    },
)

@Composable
private fun MessageList(ui: WatchUi, state: ChatState, messages: List<ChatMessage>) {
    val list = rememberLazyListState(maxOf(0, messages.lastIndex))
    val follow = rememberChatFollow(list, messages.size, messages.lastOrNull()?.id)
    LaunchedEffect(follow.isFollowing) { ui.run("chat.follow") { put("following", follow.isFollowing) } }
    SelectionContainer {
        LazyColumn(Modifier.fillMaxSize().ftScrollbar(list, onHold = follow::holdBar), list, contentPadding = PaddingValues(vertical = 6.dp)) {
            items(messages, key = ChatMessage::id, contentType = { if (it.superChat == null) 0 else 1 }) { message ->
                val active = state.active?.takeIf { it.id == message.id }
                Message(ui, message, state.showsTimestamps, active) { ui.run("chat.select") { put("id", if (active != null) null else message.id) } }
            }
        }
    }
    Box(Modifier.fillMaxSize()) {
        AnimatedVisibility(follow.offersReturn, Modifier.align(Alignment.BottomCenter).padding(bottom = 10.dp), enter = scaleIn(Otx.motion.fastSpatial()), exit = scaleOut(Otx.motion.fastEffects())) {
            ControlFillScope { FtIconButton("arrow-down", t("Video.Scroll to Bottom"), follow::returnToEnd, variant = IconButtonVariant.Primary, size = 40.dp) }
        }
    }
}

/**
 * It gets only its own part of the chat's state, which changes several times a second in a busy chat.
 *
 * @param active null unless the user tapped this message
 */
@Composable
private fun Message(ui: WatchUi, message: ChatMessage, showsTimestamps: Boolean, active: ActiveMessage?, onTap: () -> Unit) {
    val colors = Otx.colors
    val superChat = message.superChat
    val background = superChat?.let { parseHexColor(it.color) }
    val content = background?.readableText() ?: colors.text
    val isHidden = message.deleted && message.original == null
    val translation = message.translation?.takeIf { !isHidden }
    val author = message.author
    val link = pageLink("/channel/${author.id}", author.name, author.thumbnail)
    Column(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = if (background == null) 0.dp else 8.dp, vertical = if (background == null) 0.dp else 3.dp)
            .then(if (background == null) Modifier else Modifier.clip(Otx.shapes.medium).background(background))
            .then(if (active != null) Modifier.background(content.copy(alpha = 0.08f)) else Modifier)
            .clickable { if (isHidden) ui.run("chat.reveal") { put("id", message.id) } else onTap() }
            .padding(start = 16.dp, top = 5.dp, end = 16.dp, bottom = 7.dp),
        Arrangement.spacedBy(4.dp),
    ) {
        val style = Otx.type.supporting.copy(fontSize = 12.sp, lineHeight = 16.sp)
        if (superChat != null) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            FtAvatar(author.thumbnail, 32.dp, Modifier.clickableLink(null, { ui.items.openLinkMenu(link) }, RoundRipple) { ui.items.openLink(link) })
            Column(Modifier.weight(1f)) {
                Text(listOfNotNull(message.time.takeIf { showsTimestamps }, author.name).joinToString("  "), Modifier.pressLink(link), content, maxLines = 1, style = style.copy(fontWeight = FontWeight.Medium).userText())
                Text(superChat.amount, color = content, maxLines = 1, style = style.copy(fontWeight = FontWeight.Bold).tabular())
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            if (superChat == null) FtAvatar(author.thumbnail, 25.dp)
            val text = (message.original ?: message.text)
            Column(Modifier.weight(1f).padding(top = if (superChat == null) 5.dp else 0.dp)) {
                if (superChat == null) {
                    val nameColor = if (author.isOwner) colors.primary else if (author.isModerator) Color(0xFF2196F3) else if (author.isMember) Color(0xFF4CAF50) else colors.textSecondary
                    val line = buildAnnotatedString {
                        if (showsTimestamps && message.time != null) {
                            pushStyle(SpanStyle(color = colors.textTertiary)); append(message.time); append("  "); pop()
                        }
                        pushLink(LinkAnnotation.Clickable(link.url, TextLinkStyles(SpanStyle(nameColor, fontWeight = FontWeight.Bold))) { ui.items.openLink(link) })
                        append(author.name)
                        pop()
                        if (author.isVerified) { append(" "); appendInlineContent("verified", " ") }
                    }
                    ChatLine(line, link, message.badge, text, style.userText(), if (isHidden) colors.textTertiary else content, ui, isHidden)
                } else if (text.isNotEmpty()) {
                    SpanText(text, style.copy(fontSize = 14.sp, fontStyle = if (isHidden) FontStyle.Italic else null), ui.navigator::openLink, color = content, imageSize = 20f)
                }
                if (isHidden) Text(t("Video.Click to Reveal"), color = colors.textTertiary, style = Otx.type.caption)
                when (translation?.status) {
                    "loading" -> Text(t("Video.Translating Chat Message"), Modifier.alpha(0.7f), content, style = style)
                    "shown" -> Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                        FtIcon("language", null, Modifier.padding(top = 2.dp).size(15.dp), content.copy(alpha = 0.7f))
                        Text(translation.text.orEmpty(), color = content.copy(alpha = 0.85f), style = style.userText())
                    }
                }
            }
            if (active?.translatable == true && !isHidden) {
                FtIconButton("language", active.label, { ui.run("chat.translate") { put("id", message.id) } }, size = 36.dp, iconSize = 18.dp, tint = content)
            }
        }
    }
}

/** The author, their badges and what they wrote, in one flowing text. */
@Composable
private fun ChatLine(author: AnnotatedString, authorLink: LinkTarget, badge: ChatBadge?, text: List<Span>, style: TextStyle, color: Color, ui: WatchUi, isItalic: Boolean) {
    val links = linkStyles()
    val navigator = ui.navigator
    val line = remember(author, badge, text, links) {
        buildAnnotatedString {
            append(author)
            if (badge != null) { append(" "); appendInlineContent("badge", badge.label.ifEmpty { " " }) }
            append("  ")
            append(text.annotated(links, SpanStyle(), navigator::openLink, null))
        }
    }
    val inline = remember(badge, text) {
        text.inlineContent(20f) + buildMap {
            if (badge != null) put("badge", InlineTextContent(Placeholder(15.sp, 15.sp, PlaceholderVerticalAlign.TextCenter)) { AsyncImage(badge.url, badge.label, Modifier.fillMaxSize()) })
            put("verified", InlineTextContent(Placeholder(13.sp, 13.sp, PlaceholderVerticalAlign.TextCenter)) { FtIcon("verified", t("Channel.Verified"), Modifier.fillMaxSize(), Otx.colors.textTertiary) })
        }
    }
    SelectionContainer {
        LinkedText(line, if (isItalic) style.copy(fontStyle = FontStyle.Italic) else style, color = color, inlineContent = inline) { tag, label ->
            if (tag == authorLink.url) authorLink else text.linkTarget(tag, label)
        }
    }
}

@Composable
private fun SuperChats(messages: List<ChatMessage>, onOpen: (ChatMessage) -> Unit) = LazyRow(contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
    items(messages, key = ChatMessage::id) { message ->
        val background = message.superChat?.let { parseHexColor(it.color) } ?: Otx.colors.primary
        val label = t("Video.Show Super Chat Comment")
        Row(
            Modifier.clip(CircleShape).background(background).clickable(null, RoundRipple, role = Role.Button) { onOpen(message) }.semantics { contentDescription = "$label: ${message.author.name}, ${message.superChat?.amount}" }.heightIn(min = 36.dp).padding(start = 5.dp, end = 12.dp),
            Arrangement.spacedBy(6.dp),
            Alignment.CenterVertically,
        ) {
            FtAvatar(message.author.thumbnail, 26.dp)
            Text(message.superChat?.amount.orEmpty(), color = background.readableText(), maxLines = 1, style = Otx.type.label.copy(fontWeight = FontWeight.Bold).tabular())
        }
    }
}

@Composable
private fun ChatSkeleton() = ShimmerHost {
    Column(Modifier.fillMaxWidth().padding(12.dp), Arrangement.spacedBy(14.dp)) {
        repeat(8) { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(25.dp).shimmer(CircleShape))
                SkeletonLine(share = if (row % 3 == 0) 0.9f else if (row % 3 == 1) 0.6f else 0.75f)
            }
        }
    }
}
