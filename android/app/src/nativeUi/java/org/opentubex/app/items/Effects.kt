package org.opentubex.app.items

import android.util.Log
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.model.Effect
import org.opentubex.app.shell.Navigator
import org.opentubex.app.shell.PagePreview
import org.opentubex.app.shell.PromptButton
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.SettingsTarget
import org.opentubex.app.shell.SettingsWindow
import org.opentubex.app.shell.ShellActions
import org.opentubex.app.shell.Toast
import org.opentubex.app.shell.overlays.OverlayLayer
import org.opentubex.app.shell.overlays.PromptPlace
import org.opentubex.app.shell.overlays.SheetLayer
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.tabs.TabStore

/**
 * Finishes what the core cannot do on its own, see [Effect]. Every page, menu
 * and prompt uses this one place, so that the same effect does the same
 * everywhere. Safe to call from any thread.
 */
object Effects {
    /**
     * Plays the audio of a video without opening its page, as the menu's Play in
     * Background does. The player sets it. Until then the page opens.
     */
    var playInBackground: ((Route, PagePreview) -> Unit)? = null

    /** @param navigator of the tab that asked. Without one, pages open in the tab on screen. */
    fun run(effect: Effect?, navigator: Navigator? = null) {
        if (effect == null) return
        Core.scope.launch(Dispatchers.Main.immediate) {
            when (effect) {
                is Effect.Open -> open(effect, navigator ?: ActiveTabNavigator)
                is Effect.Link -> Core.launch("shell.openExternalLink", mapOf("url" to effect.url)) { report(it) }
                is Effect.Sheet -> EffectSheets.show(effect.sheet, effect.input, navigator)
                is Effect.Confirm -> confirm(effect, navigator)
                is Effect.Settings -> SettingsWindow.open(
                    if (effect.section == "downloads") SettingsTarget(view = "downloads") else SettingsTarget(section = effect.section.ifEmpty { null }, subpage = effect.tab),
                )
                is Effect.ShowTab -> TabStore.activate(effect.id)
            }
        }
    }

    /** Calls a method of the core that can answer with an effect, and finishes that. */
    inline fun <reified Input> call(method: String, input: Input, navigator: Navigator? = null) {
        val encoded = Core.json.encodeToJsonElement(kotlinx.serialization.serializer<Input>(), input)
        callRaw(method, encoded, navigator)
    }

    fun callRaw(method: String, input: JsonElement, navigator: Navigator? = null) {
        Core.scope.launch {
            try {
                run(decode(Core.callRaw(method, input)), navigator)
            } catch (error: CoreException) {
                report(error)
            }
        }
    }

    /** Shows why something that the user asked for did not work. */
    fun report(error: CoreException) {
        // The core or page that would have done it is gone, and so is what it was for.
        if (error.isRestart || error.isPageClosed) return
        Core.scope.launch(Dispatchers.Main) { ShellOverlays.toast(Toast(error.message.orEmpty(), "circle-exclamation", isImportant = true)) }
    }

    /** The answer of a method as an effect, null when it is none. */
    internal fun decode(answer: JsonElement): Effect? {
        if (answer !is JsonObject || "type" !in answer) return null
        return try {
            Core.json.decodeFromJsonElement<Effect>(answer)
        } catch (error: IllegalArgumentException) {
            Log.e("Items", "Not an effect: $answer", error)
            null
        }
    }

    private fun open(effect: Effect.Open, navigator: Navigator) {
        val route = Route(effect.route)
        val preview = PagePreview(effect.title, effect.thumbnail, effect.avatar)
        when {
            effect.audioOnly -> playInBackground?.invoke(route, preview) ?: navigator.open(route, preview)
            effect.newTab -> navigator.openInNewTab(route, preview, background = effect.background, incognito = effect.incognito)
            else -> navigator.open(route, preview)
        }
    }

    private fun confirm(effect: Effect.Confirm, navigator: Navigator?) = ShellOverlays.prompt(
        title = effect.title,
        message = effect.message,
        buttons = listOf(
            PromptButton(effect.confirm, effect.icon ?: if (effect.destructive) "trash" else "check", primary = !effect.destructive, destructive = effect.destructive) { callRaw(effect.method, effect.input, navigator) },
            PromptButton(t("Cancel"), "xmark"),
        ),
    )
}

/**
 * The sheets that effects name, see `openSheet` in src/nativeCore. Each area
 * registers its own at startup, in Areas.kt.
 */
object EffectSheets {
    fun interface Opener {
        /**
         * Opens the sheet.
         *
         * @param input what the core says about it
         * @param navigator of the page that asked for it, null outside of one
         * @param onClosed must run once it is gone, for whatever waits for that
         */
        fun open(input: JsonElement, navigator: Navigator?, onClosed: () -> Unit)
    }

    private val openers = HashMap<String, Opener>()

    fun register(name: String, opener: Opener) {
        openers[name] = opener
    }

    /** Main thread only. */
    fun show(name: String, input: JsonElement = JsonNull, navigator: Navigator? = null, onClosed: () -> Unit = {}) {
        val opener = openers[name]
        if (opener == null) {
            Log.w("Items", "No sheet is registered for $name")
            onClosed()
            return
        }
        opener.open(input, navigator, onClosed)
    }
}

/** Pages open in the tab on screen, for menus and prompts outside of a page. */
internal object ActiveTabNavigator : Navigator {
    override val current: Route get() = TabStore.active?.route ?: Route("/")
    override val isIncognito: Boolean get() = TabStore.active?.isIncognito == true
    override fun open(route: Route) = open(route, PagePreview())
    override fun open(route: Route, preview: PagePreview) {
        SettingsWindow.close()
        TabStore.open(route.fullPath, preview)
    }
    override fun openInNewTab(route: Route, background: Boolean, incognito: Boolean) = openInNewTab(route, PagePreview(), background, incognito)
    override fun openInNewTab(route: Route, preview: PagePreview, background: Boolean, incognito: Boolean) {
        if (!background) SettingsWindow.close()
        ShellActions.openInNewTab(route, preview, background, incognito)
    }
    override fun replace(route: Route) {
        TabStore.active?.let { TabStore.replace(it.id, route.fullPath) }
    }
    override fun back() {
        TabStore.active?.let { TabStore.go(it.id, -1) }
    }
    override fun openLink(url: String) = ShellActions.openLink(url)
}

/**
 * Opens a sheet that tells when it is gone, whatever closed it, and that the
 * caller can close.
 *
 * @param prompt for something in the middle of the window that asks for more than a sheet's choices do
 */
internal fun showSheet(title: String?, onClosed: () -> Unit = {}, prompt: PromptPlace? = null, bottom: Dp = 16.dp, content: @Composable ColumnScope.(close: () -> Unit) -> Unit): OverlayLayer {
    val layer = SheetLayer(title, prompt, bottom) { close ->
        DisposableEffect(Unit) { onDispose(onClosed) }
        content(close)
    }
    ShellOverlays.layers += layer
    return layer
}
