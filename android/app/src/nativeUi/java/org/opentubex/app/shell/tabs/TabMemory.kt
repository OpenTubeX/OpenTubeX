package org.opentubex.app.shell.tabs

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.opentubex.app.core.Settings
import org.opentubex.app.core.tCount
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.overlays.ShellOverlays

private const val CHECK_INTERVAL_MS = 30_000L
private const val COOLDOWN_MS = 2 * 60_000L

/** Unloads the tabs that were shown the longest time ago when memory runs short, as src/renderer/helpers/memoryPressure.js. */
internal object TabMemory {
    /** Watches the share of its memory that the app uses. Android itself tells when the device runs short. */
    suspend fun watch() {
        while (true) {
            delay(CHECK_INTERVAL_MS)
            if (Settings.get("autoUnloadTabs", true) && isAboveLimit() && unload()) delay(COOLDOWN_MS)
        }
    }

    /** @return whether there was something to unload */
    fun unload(): Boolean {
        if (!Settings.get("autoUnloadTabs", true)) return false
        val count = TabStore.unloadLeastRecentlyShown(Settings.get("autoUnloadTabPercentage", 50))
        if (count > 0) ShellOverlays.toast(tCount("Tabs Unloaded To Free Memory", count.toLong()), "memory")
        return count > 0
    }

    private suspend fun isAboveLimit(): Boolean {
        val threshold = Settings.get("autoUnloadMemoryThreshold", 50).takeIf { it in 10..90 } ?: 50
        val runtime = Runtime.getRuntime()
        // Only the rest of the memory is for the tabs. The player fills up to 40% of all of it, whichever tabs are loaded.
        fun isAbove(): Boolean {
            val video = PlayerSlot.trimBuffer()
            return runtime.totalMemory() - runtime.freeMemory() - video >= (runtime.maxMemory() - video) / 100 * threshold
        }
        if (!isAbove()) return false
        // Much of that can be waiting for its collection.
        withContext(Dispatchers.Default) { runtime.gc() }
        return isAbove()
    }
}
