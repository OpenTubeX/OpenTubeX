package org.opentubex.app.shell

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.putJsonArray
import org.opentubex.app.BuildConfig
import org.opentubex.app.LocalFiles
import org.opentubex.app.MainActivity
import org.opentubex.app.R
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.engine.session.PlaybackService
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.panels.handleSharedText
import org.opentubex.app.shell.tabs.TabStore

/** What the system asked the app to open. */
internal sealed interface Incoming {
    data class Link(val url: String) : Incoming
    data class Text(val text: String) : Incoming
    data class Shortcut(val id: String) : Incoming
    /** A file of another app, which it lets this one read for as long as the activity exists. */
    data class LocalFile(val context: Context, val uri: Uri) : Incoming
}

/** The name that shortcuts of the WebView interface carry their ID under. Pinned ones still do. */
private const val SHORTCUT_EXTRA = "shortcutId"

/** Links, shares and shortcuts, which wait until the core can tell where they lead. */
internal object IncomingIntents {
    private val scope: CoroutineScope = MainScope()
    private val waiting = ArrayList<Incoming>()
    private val opened = Channel<Unit>(Channel.CONFLATED)

    /** Called once per process. */
    fun start() {
        scope.launch {
            Core.awaitReady()
            TabStore.awaitReady()
            while (true) {
                while (waiting.isNotEmpty()) open(waiting.removeAt(0))
                opened.receive()
            }
        }
    }

    /**
     * Reads what an intent carries, and removes shared text from it, so that Android cannot replay it.
     * Any app and web page can send one, so none may name a page of the app past the checks of links.
     */
    fun receive(intent: Intent) {
        val incoming = when (intent.action) {
            Intent.ACTION_SEND -> {
                val text = intent.takeIf { it.type == "text/plain" }?.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
                intent.removeExtra(Intent.EXTRA_TEXT)
                text?.takeIf(String::isNotEmpty)?.let(Incoming::Text)
            }
            // The media notification. The page that plays can be in another tab, also in an incognito one.
            PlaybackService.ACTION_SHOW_PLAYER -> null.also { WatchSessions.current?.let(WatchSessions::returnToPage) }
            Intent.ACTION_VIEW -> intent.getStringExtra(SHORTCUT_EXTRA)?.let(Incoming::Shortcut)
                ?: intent.takeIf { it.scheme != ContentResolver.SCHEME_CONTENT }?.dataString?.let(Incoming::Link)
            else -> null
        } ?: return
        enqueue(incoming)
    }

    internal fun enqueue(incoming: Incoming) {
        // A link that arrives while the app still starts replaces the one that
        // started it. Sign-ins are no destinations, so both stay.
        if (incoming is Incoming.Link && !incoming.isSignIn) waiting.removeAll { it is Incoming.Link && !it.isSignIn }
        waiting += incoming
        opened.trySend(Unit)
    }

    private val Incoming.Link.isSignIn get() = url.startsWith("opentubex://oidc") || url.startsWith("opentubex-nightly://oidc")

    private suspend fun open(incoming: Incoming) {
        try {
            when (incoming) {
                is Incoming.Link -> Core.callRaw("shell.openAppLink", Core.json.encodeToJsonElement(UrlInput.serializer(), UrlInput(incoming.url)))
                is Incoming.Shortcut -> Core.callRaw("shell.openShortcut", Core.json.encodeToJsonElement(IdInput.serializer(), IdInput(incoming.id)))
                is Incoming.Text -> handleSharedText(incoming.text)
                is Incoming.LocalFile -> openLocalFile(incoming)
            }
        } catch (error: CoreException) {
            ShellOverlays.toast(error.message.orEmpty(), "circle-exclamation")
        }
    }
}

private suspend fun openLocalFile(incoming: Incoming.LocalFile) {
    val file = withContext(Dispatchers.IO) { LocalFiles.get(incoming.context).add(incoming.uri) }
    Core.callRaw("localFiles.open", buildJsonObject { putJsonArray("files") { if (file != null) add(Core.json.parseToJsonElement(file.toString())) } })
}

/** The launcher's shortcuts, named in the language of the app. */
internal fun updateShortcuts(context: Context) {
    val subscriptions = t("Subscriptions.Subscriptions")
    val shortcuts = buildList {
        add(Triple("refreshSubscriptions", t("Feed.Refresh Feed", "subscriptionName" to subscriptions), R.drawable.ic_shortcut_refresh))
        add(Triple("userplaylists", t("Playlists"), R.drawable.ic_shortcut_playlists))
        add(Triple("history", t("History.History"), R.drawable.ic_shortcut_history))
        if (BuildConfig.BUNDLES_YT_DLP) add(Triple("downloads", t("Settings.Download Settings.Download Settings"), R.drawable.ic_shortcut_downloads))
    }.map { (id, label, icon) ->
        ShortcutInfoCompat.Builder(context, id)
            .setShortLabel(label)
            .setIcon(IconCompat.createWithResource(context, icon))
            .setIntent(Intent(Intent.ACTION_VIEW, null, context, MainActivity::class.java).putExtra(SHORTCUT_EXTRA, id))
            .build()
    }
    // Launchers can limit how often this is called.
    runCatching { ShortcutManagerCompat.setDynamicShortcuts(context, shortcuts) }
        .onFailure { android.util.Log.e("Shell", "Failed to update the app shortcuts", it) }
}
