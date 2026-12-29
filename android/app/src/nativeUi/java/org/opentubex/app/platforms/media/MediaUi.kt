package org.opentubex.app.platforms.media

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import kotlinx.coroutines.flow.map
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.items.Effects
import org.opentubex.app.items.ItemActions
import org.opentubex.app.items.rememberPageValue
import org.opentubex.app.shell.Navigator
import org.opentubex.app.shell.PagePreview
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.pages.PageState

/** What the media page takes from the player. */
object MediaPlayer {
    /** Draws the player of a tab, with its controls, over the size it gets. Set before the first page shows. */
    var content: @Composable (page: PageState, modifier: Modifier) -> Unit = { _, _ -> }
}

/**
 * What the parts of the media page do.
 *
 * @param page null for a part that shows outside of it, such as beside a video in fullscreen
 */
@Stable
internal class MediaUi(val sessionId: String, val items: ItemActions, val page: PageState? = null) {
    val navigator: Navigator get() = items.navigator
    val input = MediaInput(sessionId)

    /** Calls a method of the core that takes the page. A failure shows as a toast. */
    fun call(method: String, input: JsonObjectBuilder.() -> Unit = {}) = Core.launch(method, withSession(input)) { Effects.report(it) }

    /** Like [call], and answers whether it worked. */
    suspend fun callRaw(method: String, input: JsonObjectBuilder.() -> Unit = {}): JsonElement? = try {
        Core.callRaw(method, withSession(input))
    } catch (error: CoreException) {
        Effects.report(error)
        null
    }

    private fun withSession(input: JsonObjectBuilder.() -> Unit): JsonObject = buildJsonObject {
        put("sessionId", sessionId)
        input()
    }

    fun open(link: MediaLink, title: String? = null, avatar: String? = null) {
        if (link.route != null) navigator.open(Route(link.route), PagePreview(title, avatar = avatar))
        else if (link.url != null) Core.launch("shell.openExternalLink", mapOf("url" to link.url)) { Effects.report(it) }
    }
}

/** Stands for a slice of a part of the page that is not open. */
@PublishedApi
internal object Closed

/** A slice of the page, null while the part that it shows is not open, such as the chat until it has loaded. */
@Composable
internal inline fun <reified Value : Any> rememberMediaSlice(ui: MediaUi, name: String): Value? {
    val values = remember(ui, name) {
        Core.decode<Value?>(Core.sliceRaw(name, Core.json.encodeToJsonElement(MediaInput.serializer(), ui.input))).map { it ?: Closed }
    }
    return rememberPageValue("$name:${ui.sessionId}", values) as? Value
}
