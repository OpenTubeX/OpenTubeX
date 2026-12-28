package org.opentubex.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import org.opentubex.app.core.Core
import org.opentubex.app.items.Effects
import org.opentubex.app.shell.PagePreview
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.tabs.TabStore

/**
 * Runs a method of the core from a computer, for tests of states that are hard
 * to reach by hand. Debug builds only, and the permission is one that only adb has:
 *
 * `adb shell "am broadcast -n org.opentubex.app.dev/org.opentubex.app.CoreCallReceiver --es method settings.update --es input '{\"id\":\"tvLayout\",\"value\":true}'"`
 *
 * With `--es route /history` instead, it opens a page in the tab on screen, and with `--es background /watch/ID` it
 * plays a video in the background.
 */
class CoreCallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        intent.getStringExtra("route")?.let(TabStore::open)
        intent.getStringExtra("background")?.let { Effects.playInBackground?.invoke(Route(it), PagePreview("Coming video")) }
        val method = intent.getStringExtra("method") ?: return
        val input = intent.getStringExtra("input")?.let(Core.json::parseToJsonElement) ?: JsonObject(emptyMap())
        Core.scope.launch {
            val start = System.nanoTime()
            val result = runCatching { Core.callRaw(method, input).toString() }.getOrElse { "failed: ${it.message}" }
            Log.i("CoreCall", "$method ${(System.nanoTime() - start) / 1_000_000} ms: ${result.take(3000)}")
        }
    }
}
