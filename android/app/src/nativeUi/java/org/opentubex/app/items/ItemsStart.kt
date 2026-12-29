package org.opentubex.app.items

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreTransport
import org.opentubex.app.items.sheets.GroupInput
import org.opentubex.app.items.sheets.SummaryInput
import org.opentubex.app.items.sheets.showAddToPlaylists
import org.opentubex.app.items.sheets.showGroupEditor
import org.opentubex.app.items.sheets.showSaveToPlaylist
import org.opentubex.app.items.sheets.showSubscriptionOptions
import org.opentubex.app.items.sheets.showVideoSummary
import org.opentubex.app.model.AddToPlaylistsInput
import org.opentubex.app.model.Menu

@Serializable
private class OptionsInput(val ids: List<String>, val name: String = "", val thumbnail: String? = null, val handle: String? = null)

/** Without a page, which the sheet names itself. */
@Serializable
private class AddInput(
    val playlistId: String? = null,
    val remotePlaylistId: String? = null,
    val queue: Boolean? = null,
    val prompt: Boolean? = null,
    val title: String? = null,
    val videoCount: Int? = null,
    val videos: List<JsonElement>? = null,
    val defaults: JsonElement? = null,
)

/** Registers the sheets that belong to no page, and starts showing what the core asks. Runs once per process. */
internal fun startItems(context: Context) {
    EffectSheets.register("saveToPlaylist") { input, _, onClosed -> showSaveToPlaylist((input as JsonObject)["video"] ?: JsonNull, onClosed) }
    EffectSheets.register("addToPlaylists") { input, _, onClosed ->
        val videos = Core.json.decodeFromJsonElement<AddInput>(input)
        showAddToPlaylists(
            with(videos) { AddToPlaylistsInput("", this.videos, playlistId, remotePlaylistId, title, videoCount, queue, prompt, defaults) }, onClosed,
        )
    }
    EffectSheets.register("videoSummary") { input, _, onClosed -> showVideoSummary(Core.json.decodeFromJsonElement<SummaryInput>(input), onClosed) }
    EffectSheets.register("subscriptionOptions") { input, _, onClosed ->
        val channel = Core.json.decodeFromJsonElement<OptionsInput>(input)
        showSubscriptionOptions(channel.ids, channel.name, channel.thumbnail, channel.handle, onClosed)
    }
    EffectSheets.register("groupEditor") { input, _, onClosed -> showGroupEditor(Core.json.decodeFromJsonElement<GroupInput>(input), onClosed) }
    CorePrompts.start(context)
    // Shared code opened the menu of a button, such as that of the devices to send a video to.
    val actions = ItemActions(ActiveTabNavigator, Core.scope)
    Core.scope.launch(Dispatchers.Main) {
        CoreTransport.events.filter { it.name == "menu" }.collect { actions.show(Core.json.decodeFromJsonElement<Menu>(it.data)) }
    }
}
