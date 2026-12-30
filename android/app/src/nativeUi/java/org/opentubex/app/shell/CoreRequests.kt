package org.opentubex.app.shell

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Log
import kotlin.coroutines.resume
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.job
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromJsonElement
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreEvent
import org.opentubex.app.core.CoreTransport
import org.opentubex.app.shell.find.FindInPage
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.search.SearchState
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.tabs.isUntitled

/** Answers what the core asks of the app, and shows what it sends. See src/nativeCore/shell/app.js. */
internal object CoreRequests {
    private val scope = MainScope()
    /** Answers the requests of the core's current page. */
    private val answers = CoroutineScope(scope.coroutineContext + SupervisorJob(scope.coroutineContext.job))

    /** Starts an activity from the app's own one, set while it exists. */
    var startActivity: (Intent) -> Unit = {}

    /** Called once per process. */
    fun start() {
        scope.launch {
            CoreTransport.events.filter { it.name in HANDLED }.collect { event ->
                runCatching { handle(event) }.onFailure { Log.e("Shell", "Failed to handle ${event.name}", it) }
            }
        }
    }

    private val HANDLED = setOf("appRequest", "toast", "toastMessage", "toastDismiss", "settingsWindow", "overlay", CoreTransport.ENDED)

    private inline fun <reified Data> CoreEvent.read(): Data = Core.json.decodeFromJsonElement(data)

    private fun handle(event: CoreEvent) {
        when (event.name) {
            // A prompt waits for the user, and other requests must not wait for it.
            "appRequest" -> answers.launch { respond(event.read()) }
            "toast" -> showToast(event.read())
            "toastMessage" -> event.read<ToastMessageEvent>().let { update -> ShellOverlays.toasts.find { it.coreId == update.id }?.message = update.message }
            "toastDismiss" -> event.read<ToastIdInput>().let { closed -> ShellOverlays.toasts.find { it.coreId == closed.id }?.isClosing = true }
            "settingsWindow" -> event.read<SettingsWindowEvent>().let { window ->
                if (window.isOpen) SettingsWindow.open(SettingsTarget(window.view, window.section, window.subpage, returnsToSettings = window.returnsToSettings))
                else SettingsWindow.close()
            }
            "overlay" -> event.read<OverlayEvent>().let { HostedOverlays.show(it.name, it.isOpen) }
            // The next page has no actions for these toasts and awaits none of these answers, but uses the same IDs.
            // The videos that the sheets are about are gone too.
            CoreTransport.ENDED -> {
                ShellOverlays.toasts.removeAll { it.coreId != null }
                answers.coroutineContext.cancelChildren()
                for (name in listOf("addToPlaylist", "createPlaylist", "openFile")) HostedOverlays.show(name, isOpen = false)
            }
        }
    }

    private suspend fun respond(request: CoreRequest) {
        val response = try {
            TabStore.awaitReady()
            CoreResponse(request.id, result = answer(request.kind, request.data) ?: JsonNull)
        } catch (ended: CancellationException) {
            throw ended
        } catch (error: Exception) {
            Log.e("Shell", "Failed to answer ${request.kind}", error)
            CoreResponse(request.id, error = error.message ?: error.toString())
        }
        Core.launch("shell.respond", response)
    }

    private inline fun <reified Data> JsonElement.read(): Data = Core.json.decodeFromJsonElement(this)
    private fun Boolean.json() = JsonPrimitive(this)
    private fun String?.json() = this?.let(::JsonPrimitive)

    private suspend fun answer(kind: String, data: JsonElement): JsonElement? {
        when (kind) {
            "tabs.open" -> data.read<OpenPageRequest>().let { page ->
                val route = page.route ?: TabStore.landingPage
                if (!page.replace) return TabStore.open(route, PagePreview(page.title), page.tabId, page.newTab, page.makeActive, page.lazyLoad, page.incognito).json()
                val tabId = page.tabId ?: TabStore.active?.id ?: return null
                return if (TabStore.replace(tabId, route, page.title, page.replacesPath)) tabId.json() else null
            }
            "tabs.create" -> data.read<OpenPageRequest>().let { page ->
                return TabStore.create(page.route ?: TabStore.landingPage, page.title.orEmpty(), page.makeActive, page.incognito, page.lazyLoad).json()
            }
            "tabs.activate" -> return TabStore.activate(data.read<TabIdInput>().tabId ?: return false.json()).json()
            "tabs.close" -> return TabStore.close(data.read<TabIdInput>().tabId ?: return false.json()).json()
            "tabs.closeActive" -> TabStore.active?.let(ShellActions::closeTab)
            "tabs.restore" -> return TabStore.reopenClosed(data.read<TabIdInput>().tabId).json()
            "tabs.clearClosed" -> return TabStore.clearClosed().json()
            "tabs.reload" -> return TabStore.reload(data.read<TabIdInput>().tabId ?: TabStore.active?.id ?: return false.json()).json()
            "tabs.go" -> data.read<HistoryRequest>().let { return TabStore.go(it.tabId ?: TabStore.active?.id ?: return false.json(), it.offset).json() }
            "tabs.setTitle" -> data.read<TabTitleRequest>().let { change ->
                TabStore.session?.tab(change.tabId)
                    ?.takeIf { change.untitledRoute == null || (it.entry.route == change.untitledRoute && it.isUntitled) }
                    ?.let { TabStore.setTitle(it.id, it.entry.key, change.title) }
            }
            "tabs.applySync" -> data.read<ApplySyncRequest>().let { return TabStore.applySynced(it.session, it.readTabs).json() }
            "tabs.openSession" -> return TabStore.openSynced(data.read<OpenSessionRequest>().session).json()
            "settings.open" -> data.read<SettingsRequest>().let { SettingsWindow.open(SettingsTarget(it.view, it.section, it.subpage, it.match)) }
            "settings.close" -> SettingsWindow.close()
            "search.focus" -> SearchState.open(selectText = true)
            "find.open" -> FindInPage.start()
            "openExternal" -> openExternal(data.read<UrlInput>().url)
            "share" -> share(data.read<UrlInput>().url)
            "confirm" -> return confirm(data.read()).json()
            "player.shortcut" -> PlayerSlot.runShortcut(data.read<ShortcutRequest>().shortcut)
            "player.restart" -> PlayerSlot.restart()
            else -> throw IllegalArgumentException("Unknown request $kind")
        }
        return null
    }

    private fun showToast(event: ToastEvent) {
        fun run(button: Int?) = Core.launch("shell.toastAction", ToastActionInput(event.id, button))
        ShellOverlays.toast(
            Toast(
                message = event.message,
                icon = event.icon,
                image = event.image,
                durationMs = event.time ?: Toast.PERSISTENT,
                buttons = event.buttons.mapIndexed { index, button -> PromptButton(button.label, button.icon, button.primary) { run(index) } },
                isAvatar = event.avatar,
                verticalButtons = event.verticalButtons,
                isDismissible = event.dismissible,
                closesOnSelect = event.dismissOnAction,
                onClose = { Core.launch("shell.toastClosed", ToastIdInput(event.id)) },
                onSelect = if (event.hasAction) ({ run(null) }) else null,
            ),
            coreId = event.id,
        )
    }

    /** The value of the chosen button, or null without a choice. */
    private suspend fun confirm(prompt: CorePrompt): String? = suspendCancellableCoroutine { continuation ->
        ShellOverlays.prompt(
            title = prompt.title,
            message = prompt.message,
            buttons = prompt.buttons.map { option ->
                PromptButton(option.label, option.icon, option.primary, option.destructive) { continuation.resume(option.value) }
            },
            onDismiss = { continuation.resume(null) },
        )
        val layer = ShellOverlays.layers.last()
        continuation.invokeOnCancellation { layer.close() }
    }

    private fun openExternal(url: String) {
        // Browsers that support it show the page in a tab over the app, for which this marks the intent.
        val extras = Bundle().apply { putBinder("android.support.customtabs.extra.SESSION", null) }
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).putExtras(extras).putExtra("android.support.customtabs.extra.TITLE_VISIBILITY", 1))
        } catch (missing: ActivityNotFoundException) {
            Log.w("Shell", "No app opens a link", missing)
            ShellOverlays.toast(url, "circle-exclamation")
        }
    }

    fun share(text: String) {
        startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null))
    }
}
