package org.opentubex.app.shell.tabs

import androidx.core.util.AtomicFile
import java.io.File
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.longOrNull

/** What survives a restart. Tabs that turning tabs off hid are part of [session]. */
@Serializable
data class SavedTabs(
    val session: TabSession,
    /** The shared session these tabs belong to, which another device may have started. */
    val syncSessionId: String = "mobile",
    val updatedAt: Long = 0,
)

private val json = Json { ignoreUnknownKeys = true; coerceInputValues = true }

/** Incognito tabs leave nothing behind, and other tabs keep their history only when the user wants that. */
fun TabSession.persisted(rememberHistory: Boolean): TabSession {
    fun Tab.trimmed() = (if (rememberHistory) this else copy(history = listOf(entry), historyIndex = 0)).let { it.copy(history = it.history.map(HistoryEntry::persisted)) }
        .copy(isLoading = false, isPlaying = false, mountRevision = 1, load = if (isUnloaded) TabLoad.Unloaded else TabLoad.Loaded)
    val kept = tabs.filterNot(Tab::isIncognito).map(Tab::trimmed)
    return copy(
        tabs = kept,
        closedTabs = closedTabs.map(Tab::trimmed),
        activeTabId = kept.find { it.id == activeTabId }?.id ?: kept.firstOrNull()?.id.orEmpty(),
    )
}

/** Without the position that a reload continues at, as a restored tab uses the newer saved one. */
private fun HistoryEntry.persisted(): HistoryEntry {
    if ("oneTimeTimestamp=" !in route) return this
    val address = route.substringBefore('#')
    val query = address.substringAfter('?', "").split('&').filterNot { it.startsWith("oneTimeTimestamp=") }
    return copy(route = address.substringBefore('?') + (if (query.isEmpty()) "" else query.joinToString("&", "?")) + route.removePrefix(address))
}

/** The file with the open tabs. It holds the pages the user visits, so backups leave it out. */
class SavedTabsFile(file: File) {
    private val file = AtomicFile(file)

    fun read(): SavedTabs? = try {
        if (!file.baseFile.exists()) null else json.decodeFromString<SavedTabs>(file.readFully().decodeToString())
    } catch (error: Exception) {
        android.util.Log.e("Tabs", "Failed to read the saved tabs", error)
        null
    }

    fun write(saved: SavedTabs) {
        val stream = file.startWrite()
        try {
            stream.write(json.encodeToString(SavedTabs.serializer(), saved).encodeToByteArray())
            file.finishWrite(stream)
        } catch (error: Exception) {
            file.failWrite(stream)
            throw error
        }
    }
}

/** Reads the tabs that the WebView interface saved in its web storage, see CapacitorTabService.js. */
fun parseWebViewTabs(value: JsonElement): SavedTabs? {
    val saved = value as? JsonObject ?: return null
    val tabs = saved.tabs("tabs")
    if (tabs.isEmpty()) return null
    return SavedTabs(
        session = TabSession(
            tabs = tabs,
            activeTabId = saved.text("activeTabId").orEmpty(),
            closedTabs = saved.tabs("closedTabs"),
            selectionRevision = (saved["selectionRevision"] as? JsonPrimitive)?.intOrNull ?: 0,
        ),
        syncSessionId = saved.text("syncSessionId") ?: "mobile",
        updatedAt = (saved["updatedAt"] as? JsonPrimitive)?.longOrNull ?: 0,
    )
}

private fun JsonObject.text(name: String) = (this[name] as? JsonPrimitive)?.contentOrNull
private fun JsonObject.flag(name: String) = (this[name] as? JsonPrimitive)?.booleanOrNull == true

private fun JsonObject.tabs(name: String): List<Tab> =
    (runCatching { this[name]?.jsonArray }.getOrNull() ?: emptyList()).mapNotNull { parseWebViewTab(it as? JsonObject ?: return@mapNotNull null) }

private fun parseWebViewTab(tab: JsonObject): Tab? {
    val id = tab.text("id")?.ifEmpty { null } ?: return null
    val route = (tab["route"] as? JsonObject)?.let(::parseWebViewRoute) ?: return null
    val title = normalizeLegacyTitle(tab.text("title")).ifEmpty { defaultTabTitle(route) }
    val history = (runCatching { tab["history"]?.jsonArray }.getOrNull() ?: emptyList()).map { element ->
        val entry = element as? JsonObject ?: JsonObject(emptyMap())
        val entryRoute = (entry["route"] as? JsonObject)?.let(::parseWebViewRoute) ?: "/"
        HistoryEntry(entryRoute, normalizeLegacyTitle(entry.text("title")).ifEmpty { entryRoute }, entry.flag("titlePending"))
    }.ifEmpty { listOf(HistoryEntry(route, title)) }
    val index = ((tab["historyIndex"] as? JsonPrimitive)?.intOrNull ?: history.lastIndex).coerceIn(0, history.lastIndex)
    return Tab(
        id = id,
        title = title,
        // The tab's own route and title are newer than the ones in its history.
        history = history.mapIndexed { position, entry -> if (position == index) entry.copy(route = route, title = title) else entry },
        historyIndex = index,
        isPinned = tab.flag("isPinned"),
        placementOpenerTabId = tab.text("placementOpenerTabId"),
        load = if (tab.flag("isUnloaded")) TabLoad.Unloaded else TabLoad.Loaded,
        automaticallyUnloaded = tab.flag("isUnloaded") && tab.flag("automaticallyUnloaded"),
    )
}

private fun parseWebViewRoute(route: JsonObject): String =
    route.text("fullPath")?.ifEmpty { null } ?: route.text("path")?.ifEmpty { null } ?: "/"
