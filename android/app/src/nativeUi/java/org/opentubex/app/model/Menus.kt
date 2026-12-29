package org.opentubex.app.model

import androidx.compose.runtime.Immutable
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlinx.serialization.json.JsonElement

/** A menu that the core built. `menu.run` runs an entry and answers with an [Effect], or null. */
@Immutable
@Serializable
data class Menu(
    val id: String,
    val title: String = "",
    val thumbnail: String? = null,
    /** The buttons of a page's header, and the quick actions of a card's sheet. */
    val actions: List<MenuAction> = emptyList(),
    val items: List<MenuAction> = emptyList(),
)

@Immutable
@Serializable
data class MenuAction(
    val id: String = "",
    val label: String = "",
    /** For buttons without much room. */
    val shortLabel: String? = null,
    val icon: String? = null,
    /** Shown as a button above the list in sheets. */
    val quick: Boolean = false,
    val checked: Boolean = false,
    /** Whether [checked] says something, as for a choice or a pressed button. */
    val isToggle: Boolean = false,
    val disabled: Boolean = false,
    val destructive: Boolean = false,
    /** A remote selects it first. */
    val focus: Boolean = false,
    /** Takes something back, which swipes show differently. */
    val undo: Boolean = false,
    val submenu: List<MenuAction> = emptyList(),
    /** Does something of its own besides opening [submenu]. */
    val runs: Boolean = false,
    val separator: Boolean = false,
)

@Serializable
data class RunMenu(val menu: String, val item: String)

@Serializable
data class SwipeInput(val list: String, val key: String, /** `left` or `right` */ val direction: String)

@Immutable
@Serializable
data class SwipeAction(val menu: String, val item: MenuAction)

/** What the interface does after an action that the core cannot finish on its own. */
@OptIn(ExperimentalSerializationApi::class)
@Serializable
@JsonClassDiscriminator("type")
sealed interface Effect {
    @Serializable
    @SerialName("open")
    data class Open(
        val route: String = "",
        val newTab: Boolean = false,
        val background: Boolean = false,
        val incognito: Boolean = false,
        val audioOnly: Boolean = false,
        val title: String? = null,
        val avatar: String? = null,
        val thumbnail: String? = null,
    ) : Effect

    /** Opens the address outside of the app. */
    @Serializable
    @SerialName("link")
    data class Link(val url: String) : Effect

    /** Shows a sheet of the app, which gets [input]. */
    @Serializable
    @SerialName("sheet")
    data class Sheet(val sheet: String, val input: JsonElement) : Effect

    /** Asks, and calls [method] with [input] when the user agrees. */
    @Serializable
    @SerialName("confirm")
    data class Confirm(
        val title: String,
        val message: String? = null,
        val confirm: String,
        val icon: String? = null,
        val destructive: Boolean = false,
        val method: String,
        val input: JsonElement,
    ) : Effect

    @Serializable
    @SerialName("settings")
    data class Settings(val section: String = "", val tab: String? = null) : Effect

    /** Switches to a tab that shows the page already. */
    @Serializable
    @SerialName("tab")
    data class ShowTab(val id: String) : Effect
}

/** A question, sheet or file picker that shared code waits for, ended with `prompt.answer`. */
@OptIn(ExperimentalSerializationApi::class)
@Serializable
@JsonClassDiscriminator("kind")
sealed interface CorePrompt {
    /** Which prompt an answer is for, as another one can take its place meanwhile. */
    val id: Int

    @Serializable
    @SerialName("confirm")
    data class Confirm(override val id: Int, val title: String, val message: String, val confirm: String, val cancel: String) : CorePrompt

    /** Offers the groups for channels that were just subscribed to. */
    @Serializable
    @SerialName("groups")
    data class Groups(override val id: Int, val channelIds: List<String>, val title: String) : CorePrompt

    @Serializable
    @SerialName("download")
    data class Download(
        override val id: Int,
        val videoId: String? = null,
        val externalUrl: String? = null,
        val title: String,
        val thumbnail: String? = null,
    ) : CorePrompt

    /** Asks the user to pick files with the system's picker. */
    @Serializable
    @SerialName("files")
    data class Files(
        override val id: Int,
        val description: String,
        val mimeTypes: List<String>,
        val extensions: List<String> = emptyList(),
        val multiple: Boolean = false,
    ) : CorePrompt
}

@Serializable
data class PromptAnswer(val kind: String, val id: Int, val confirmed: Boolean = false, val files: List<PickedFile> = emptyList())

/** A content URI that the app may read, and the file's name. */
@Serializable
data class PickedFile(val uri: String, val name: String)

@Immutable
@Serializable
data class ShareMenu(val title: String, val canIncludeTimestamp: Boolean = false, val sections: List<ShareSection> = emptyList())

/** [kind] is `youtube`, `invidious` or `external`. */
@Immutable
@Serializable
data class ShareSection(val kind: String, val label: String, val links: List<ShareLink> = emptyList())

@Immutable
@Serializable
data class ShareLink(
    val embed: Boolean = false,
    /** What sharing and copying use, which can be shorter than [opened]. */
    val shared: String,
    val opened: String,
    /** The message once it is in the clipboard. */
    val copied: String? = null,
)

/** `type` is `video`, `channel`, `playlist` or `post`. */
@Serializable
data class ShareInput(val type: String = "video", val id: String = "", val playlistId: String = "", val externalUrl: String = "")
