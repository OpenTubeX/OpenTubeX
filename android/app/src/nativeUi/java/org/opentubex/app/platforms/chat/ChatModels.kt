package org.opentubex.app.platforms.chat

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable
import org.opentubex.app.model.Choice

/** A message of a Twitch chat, as src/nativeCore/media/chatMessages.js formats it. */
@Immutable
@Serializable
internal data class ChatMessage(
    val id: String,
    val login: String = "",
    val name: String = "",
    val color: String? = null,
    val time: String? = null,
    /** The channel of a shared chat that it was sent in. */
    val source: ChatSource? = null,
    val badges: List<ChatBadge> = emptyList(),
    val parts: List<ChatPart> = emptyList(),
    /** False for events to which the viewer added nothing. */
    val showsContent: Boolean = true,
    val isAction: Boolean = false,
    val notice: ChatNotice? = null,
    val label: ChatLabel? = null,
    val reply: ChatReply? = null,
    /** The bar at its side: `primary`, a color of Twitch's announcements, or `muted`. */
    val accent: String? = null,
    val isDeleted: Boolean = false,
    val isMention: Boolean = false,
    val canReply: Boolean = false,
    val canTranslate: Boolean = false,
)

@Immutable
@Serializable
internal data class ChatSource(val name: String, val avatar: String)

@Immutable
@Serializable
internal data class ChatBadge(val title: String = "", val url: String)

/** [type] is `text`, `emote`, `link`, `mention` or `cheer`. The first of the [images] is covered by the others. */
@Immutable
@Serializable
internal data class ChatPart(
    val type: String = "text",
    val text: String = "",
    val images: List<String> = emptyList(),
    val giant: Boolean = false,
    val link: String? = null,
    val login: String? = null,
    val color: String? = null,
)

/** Something that happened, around the name of whom it is about. */
@Immutable
@Serializable
internal data class ChatNotice(val icon: String, val before: String = "", val after: String = "", val user: ChatUser? = null)

@Immutable
@Serializable
internal data class ChatUser(val login: String, val name: String = login, val color: String = "")

@Immutable
@Serializable
internal data class ChatLabel(val icon: String, val text: String)

@Immutable
@Serializable
internal data class ChatReply(val id: String, val threadId: String? = null, val name: String = "", val text: String = "", val isDeleted: Boolean = false)

/** The answer of `twitchChat.open`. */
@Serializable
internal data class OpenedChat(val revision: Int, val messages: List<ChatMessage> = emptyList())

/** The event `twitchChat.changes`. */
@Serializable
internal data class ChatChange(
    val sessionId: String,
    val revision: Int,
    /** At the end, unless [order] says otherwise. */
    val add: List<ChatMessage> = emptyList(),
    val update: List<ChatMessage> = emptyList(),
    /** The IDs of the whole list, where messages did not only join at the end and leave from the start. */
    val order: List<String>? = null,
    /** How many messages left from the start. */
    val drop: Int = 0,
) {
    fun applyTo(messages: List<ChatMessage>): List<ChatMessage> {
        val updates = update.associateBy(ChatMessage::id)
        if (order != null) {
            val all = (messages + add).associateBy(ChatMessage::id) + updates
            return order.mapNotNull(all::get)
        }
        val kept = messages.drop(drop)
        return (if (updates.isEmpty()) kept else kept.map { updates[it.id] ?: it }) + add
    }
}

/** The slice `twitchChat.state`. */
@Immutable
@Serializable
internal data class ChatState(
    val title: String = "",
    val closeLabel: String = "",
    val isReplay: Boolean = false,
    /** Shown instead of the messages: an error, or that there are none. */
    val status: ChatLabel? = null,
    val settings: List<ChatSetting> = emptyList(),
    val panelHeight: Int? = null,
    val shared: List<SharedChannel> = emptyList(),
    /** Null while signed out, when the chat can only be read. */
    val account: ChatAccount? = null,
    val modes: List<String> = emptyList(),
    val notice: String? = null,
    val reply: ReplyTarget? = null,
    val thread: ChatThread? = null,
    val canTranslate: Boolean = false,
    val translations: Map<String, ChatTranslation> = emptyMap(),
    val active: ActiveMessage? = null,
    val canPickEmotes: Boolean = false,
    val emotesRevision: Int = 0,
    val rewards: RewardsButton? = null,
    val showsUser: Boolean = false,
)

@Immutable
@Serializable
internal data class ChatSetting(val id: String, val label: String, val on: Boolean = false, val isEmotes: Boolean = false)

@Immutable
@Serializable
internal data class SharedChannel(val id: String, val name: String, val avatar: String? = null, val viewers: String? = null, val route: String? = null, val url: String? = null)

@Immutable
@Serializable
internal data class ChatAccount(val name: String, val placeholder: String, val joined: Boolean = false)

@Immutable
@Serializable
internal data class ReplyTarget(val id: String, val label: String, val text: String = "")

@Immutable
@Serializable
internal data class ChatThread(val id: String, val missingStart: Boolean = false, val messages: List<ChatMessage> = emptyList())

@Immutable
@Serializable
internal data class ChatTranslation(val loading: Boolean = false, val text: String = "")

/** The message that the user tapped. */
@Immutable
@Serializable
internal data class ActiveMessage(val id: String, val offersTranslation: Boolean = false, val label: String = "")

@Immutable
@Serializable
internal data class RewardsButton(val label: String, val open: Boolean = false)

/** The slice `twitchChat.composer`: the message box, whose [text] the app takes over once the [revision] changes. */
@Immutable
@Serializable
internal data class ComposerState(
    val text: String = "",
    val caret: Int = 0,
    val revision: Int = 0,
    val focusRequests: Int = 0,
    /** The images of the emotes that the text names. */
    val emotes: Map<String, String> = emptyMap(),
    val charactersLeft: CharactersLeft? = null,
    val suggestionsLabel: String = "",
    val suggestions: List<ChatSuggestion> = emptyList(),
    val translation: OutgoingTranslation? = null,
)

@Immutable
@Serializable
internal data class CharactersLeft(val count: Int, val label: String)

@Immutable
@Serializable
internal data class ChatSuggestion(val key: String, val name: String, val image: String? = null, val color: String? = null, val detail: String? = null)

@Immutable
@Serializable
internal data class OutgoingTranslation(
    val language: String = "",
    val languages: List<Choice> = emptyList(),
    val loading: Boolean = false,
    /** What the message says in the other language. */
    val sends: String? = null,
    val hint: String = "",
    val canEdit: Boolean = false,
)

/** The slice `twitchChat.user`: the card of a viewer. */
@Immutable
@Serializable
internal data class UserCard(
    val login: String,
    val name: String = login,
    val showsLogin: Boolean = false,
    val color: String? = null,
    val avatar: String? = null,
    val badges: List<ChatBadge> = emptyList(),
    val facts: List<ChatLabel> = emptyList(),
    val canMention: Boolean = false,
    val route: String? = null,
    val url: String? = null,
    val messages: List<ChatMessage> = emptyList(),
    val empty: String = "",
)

/** The slice `twitchChat.rewards`. */
@Immutable
@Serializable
internal data class Rewards(
    val title: String = "",
    val balance: String? = null,
    val balanceLabel: String? = null,
    val pointsImage: String? = null,
    val error: String? = null,
    val empty: String? = null,
    val rewards: List<Reward> = emptyList(),
    val selected: SelectedReward? = null,
)

@Immutable
@Serializable
internal data class Reward(
    val id: String,
    val type: String,
    val title: String = "",
    val image: String? = null,
    val color: String? = null,
    val cost: String = "",
    /** Why it cannot be redeemed now. */
    val status: String? = null,
    val enabled: Boolean = false,
)

@Immutable
@Serializable
internal data class SelectedReward(
    val prompt: String? = null,
    val needsText: Boolean = false,
    val text: String = "",
    val picksEmote: Boolean = false,
    val emote: ChatEmote? = null,
    val error: String? = null,
    val redeemLabel: String = "",
    val canRedeem: Boolean = false,
    val redeeming: Boolean = false,
)

/** The answer of `twitchChat.emotes`: headings and emotes in order. */
@Serializable
internal data class EmotePage(val count: Int = 0, val offset: Int = 0, val items: List<EmoteEntry> = emptyList())

@Immutable
@Serializable
internal data class EmoteEntry(val key: String, val title: String? = null, val emote: ChatEmote? = null)

@Immutable
@Serializable
internal data class ChatEmote(val id: String, val name: String, val image: String, val label: String = name, val locked: Boolean = false)
