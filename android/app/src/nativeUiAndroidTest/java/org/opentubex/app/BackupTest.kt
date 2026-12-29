package org.opentubex.app

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.core.Core
import org.opentubex.app.core.Settings
import org.opentubex.app.shell.SettingsTarget
import org.opentubex.app.shell.SettingsWindow

class BackupTest {
    @get:Rule internal val files = TestFiles()
    @get:Rule internal val app = NativeApp()

    @Test fun backupOfAnotherDeviceIsCompleteAfterARestartAndChangesNothingWhenItIsImportedAgain() {
        app.launch()
        importBackup(files.add("backup.zip", zip(BACKUP)))
        assertRestored()
        // Android can delete what the web page of the core stores, but not the library.
        app.script("indexedDB.databases().then(databases => databases.forEach(({ name }) => indexedDB.deleteDatabase(name)))")
        app.restart()
        assertRestored()
        app.open("/history")
        app.screen.waitFor("Füße & \"quotes\" – 日本語")
        app.open("/playlist/tour-list?playlistType=user")
        app.screen.scrollTo("Third on the list")

        val data = databases()
        importBackup(files.add("same-backup.zip", zip(BACKUP)))
        assertUnchanged("Importing the backup again", data, databases())
        importBackup(files.add("own-backup.zip", exportBackup()))
        assertUnchanged("Importing the app's own backup", data, databases())
    }

    @Test fun exportedBackupHoldsTheLibraryButNoSecrets() {
        app.launch()
        app.library.addHistory(app.library.videos(2))
        app.library.addPlaylist("Sample list", app.library.videos(2, "Listed video"))
        app.set("defaultPlayback", 1.75)
        for (secret in listOf("yatteePassword", "syncServerToken", "syncServerPrivacyKey")) app.core { callRaw("settings.update", parse("""{ "id": "$secret", "value": "$SECRET" }""")) }

        val backup = unzip(exportBackup())
        assertEquals(listOf("sample00001", "sample00002"), backup.array("history.json").map { it.jsonObject.text("videoId").orEmpty() }.sorted())
        val playlist = backup.array("playlists.json").map(JsonElement::jsonObject).single { it.text("playlistName") == "Sample list" }
        assertEquals(listOf("Listed video 1", "Listed video 2"), playlist["videos"]!!.jsonArray.map { it.jsonObject.text("title") })
        assertEquals("1.75", parse(backup.getValue("settings.json")).jsonObject.text("defaultPlayback"))
        for ((name, content) in backup) assertFalse("$name holds a secret", SECRET in content)
    }

    private fun openDataSettings() {
        onMain { SettingsWindow.open(SettingsTarget(section = "data")) }
        app.dismissToasts()
    }

    private fun importBackup(file: android.net.Uri) {
        files.picked = file
        openDataSettings()
        app.screen.scrollTo(label("Settings.Data Settings.Import backup"))
        app.screen.click(label("Settings.Data Settings.Import backup"))
        // It pushes the button away.
        app.screen.waitFor(label("Settings.Data Settings.Import Preview.Title"))
        app.screen.scrollTo(label("Settings.Data Settings.Import selected data"))
        app.screen.click(label("Settings.Data Settings.Import selected data"))
        app.screen.waitFor(label("Settings.Data Settings.Backup imported"))
        app.dismissToasts()
        onMain { SettingsWindow.close() }
    }

    private fun exportBackup(): ByteArray {
        openDataSettings()
        app.screen.scrollTo(label("Settings.Data Settings.Export backup"))
        app.screen.click(label("Settings.Data Settings.Export backup"))
        app.screen.scrollTo(label("Settings.Data Settings.Export selected data"))
        app.screen.click(label("Settings.Data Settings.Export selected data"))
        app.screen.waitFor(label("Settings.Data Settings.Backup exported"))
        app.dismissToasts()
        onMain { SettingsWindow.close() }
        return files.read(files.saved!!)
    }

    private fun assertRestored() {
        assertHolds("profiles", "_id", BACKUP.array("profiles.json"), app.library.saved("profiles"))
        assertHolds("history", "videoId", BACKUP.array("history.json"), app.library.saved("history"))
        assertHolds("searches", "_id", BACKUP.array("searchHistory.json"), app.library.saved("search-history"))
        assertHolds("watch time", "date", parse(BACKUP.getValue("watchStats.json")).jsonObject["records"]!!.jsonArray, app.library.saved("watch-stats"))
        assertHolds("pinned comments", "_id", BACKUP.array("commentPins.json"), app.library.saved("comment-pins"))
        assertHolds("history of the profile", "videoId", BACKUP.array("profile-data/0/history.json"), app.library.saved("profile-6b696473-history"))
        val playlists = databases()
        for (playlist in BACKUP.array("playlists.json").map(JsonElement::jsonObject)) {
            // An import counts as a change of the playlist.
            assertHolds("playlists", "_id", listOf(JsonObject(playlist - "videos" - "lastUpdatedAt")), app.library.saved("playlists"))
            val videos = playlists.getValue("playlists").filterKeys { it.startsWith("${playlist.text("_id")}/") }.values.map(::parse)
            assertEquals("The videos of a playlist", playlist["videos"]!!.jsonArray.map { it.jsonObject.text("title") }, videos.map { it.jsonObject.text("title") })
            assertHolds("videos of a playlist", "playlistItemId", playlist["videos"]!!.jsonArray, videos.map(JsonElement::jsonObject))
        }
        val settings = parse(BACKUP.getValue("settings.json")).jsonObject
        for ((id, value) in settings) waitUntil("The interface has $id: $value") { Settings.values[id] == value }
        val saved = app.library.saved("settings").associate { it.text("_id") to it["value"] }
        for ((id, value) in settings) assertEquals("The setting $id", value, saved[id])
    }

    /** Fields that the app adds are fine, missing and changed ones are not. */
    private fun assertHolds(what: String, key: String, expected: List<JsonElement>, saved: List<JsonObject>) {
        for (record in expected.map(JsonElement::jsonObject)) {
            val match = saved.find { it[key] == record[key] } ?: throw AssertionError("The $what lack ${record[key]}: $saved")
            for ((field, value) in record) assertEquals("$field of ${record[key]} in the $what", value, match[field])
        }
    }

    private fun assertUnchanged(what: String, before: Map<String, Map<String, String>>, after: Map<String, Map<String, String>>) {
        for (name in before.keys + after.keys) assertEquals("$what changes $name", before[name].orEmpty().toList().joinToString("\n"), after[name].orEmpty().toList().joinToString("\n"))
    }

    /** All records by their IDs, also those of the profile with data of its own. */
    private fun databases(): Map<String, Map<String, String>> =
        listOf("settings", "profiles", "playlists", "history", "search-history", "watch-stats", "comment-pins", "profile-6b696473-history").associateWith { name ->
            val rows = app.script(
                """window.Capacitor.nativePromise('LibraryDatabase', 'execute', { name: '$name', statements: [
                    ["SELECT id, data FROM docs ORDER BY id", []], ["SELECT parent || '/' || pos, data FROM children ORDER BY parent, pos", []]
                ] }).then(({ results }) => results.flat())""",
            ) as JsonArray
            rows.associate { row ->
                val (id, data) = row.jsonArray.map { it.jsonPrimitive.content }
                // When a playlist was imported, and when the app last counted the watch time.
                id to data.replace(Regex(if (name == "playlists") """"lastUpdatedAt":\d+""" else """"completedAt":\d+"""), "")
            }
        }

    private companion object {
        const val SECRET = "never-in-a-backup"

        fun parse(text: String): JsonElement = Core.json.parseToJsonElement(text)
        fun JsonObject.text(name: String) = this[name]?.takeUnless { it is JsonNull }?.jsonPrimitive?.content
        fun Map<String, String>.array(name: String) = parse(getValue(name)).jsonArray

        /** From src/renderer/helpers/unifiedBackup.js. The profile `kids` has data of its own. */
        val BACKUP = mapOf(
            "manifest.json" to """
                { "format": "opentubex-backup", "version": 2, "createdAt": "2026-05-04T10:00:00.000Z",
                  "sections": ["settings", "profiles", "playlists", "history", "searchHistory", "watchStats", "commentPins"],
                  "profileData": [{ "id": "kids", "sections": ["history"] }] }
            """,
            "settings.json" to """
                { "baseTheme": "dracula", "defaultPlayback": 1.25, "landingPage": "history", "uiScale": 95, "hideVideoViews": true, "rememberTabNavigationHistory": true }
            """,
            "profiles.json" to """
                [{ "_id": "allChannels", "name": "All Channels", "bgColor": "#000000", "textColor": "#FFFFFF", "subscriptions": [
                    { "id": "UC0000000000000000000001", "name": "First channel", "thumbnail": "https://yt3.ggpht.com/first" },
                    { "id": "UC0000000000000000000002", "name": "Second channel", "thumbnail": "https://yt3.ggpht.com/second" }] },
                 { "_id": "music", "name": "Müsik 🎵", "bgColor": "#112233", "textColor": "#FFFFFF", "subscriptions": [
                    { "id": "UC0000000000000000000002", "name": "Second channel", "thumbnail": "https://yt3.ggpht.com/second" }] },
                 { "_id": "kids", "name": "Kids", "bgColor": "#445566", "textColor": "#FFFFFF", "separate": true, "subscriptions": [] }]
            """,
            "playlists.json" to """
                [{ "_id": "tour-list", "playlistName": "Tour \"list\"", "description": "Two\nlines", "protected": false, "createdAt": 1770000000000, "lastUpdatedAt": 1770000001000, "videos": [
                    { "videoId": "listed00003", "title": "First on the list", "author": "First channel", "authorId": "UC0000000000000000000001", "lengthSeconds": 60, "timeAdded": 1770000000003, "playlistItemId": "item-c", "type": "video" },
                    { "videoId": "listed00001", "title": "Second on the list", "author": "First channel", "authorId": "UC0000000000000000000001", "lengthSeconds": 60, "timeAdded": 1770000000001, "playlistItemId": "item-a", "type": "video" },
                    { "videoId": "listed00003", "title": "Third on the list", "author": "First channel", "authorId": "UC0000000000000000000001", "lengthSeconds": 60, "timeAdded": 1770000000002, "playlistItemId": "item-b", "type": "video" }] }]
            """,
            "history.json" to """
                [{ "videoId": "watched0001", "title": "Füße & \"quotes\" – 日本語", "author": "First channel", "authorId": "UC0000000000000000000001", "published": 1760000000000, "description": "", "viewCount": 12, "lengthSeconds": 605, "watchProgress": 302.5, "timeWatched": 1770000000000, "isLive": false, "type": "video", "lastViewedPlaylistId": "tour-list", "lastViewedPlaylistType": "user", "lastViewedPlaylistItemId": "item-a" },
                 { "videoId": "watched0002", "title": "Watched to its end", "author": "Second channel", "authorId": "UC0000000000000000000002", "published": 1760000000000, "description": "", "viewCount": 0, "lengthSeconds": 100, "watchProgress": 100, "timeWatched": 1770000100000, "isLive": false, "isWatched": true, "type": "video" }]
            """,
            "searchHistory.json" to """[{
                "_id": "search-history:[\"some \\\"search\\\"\",\"relevance\",\"\",\"all\",\"\",[]]", "query": "some \"search\"", "lastUpdatedAt": 1770000000000,
                "searchSettings": { "prioritize": "relevance", "time": "", "type": "all", "duration": "", "features": [] }
            }]""",
            "watchStats.json" to """{ "records": [{ "date": "2026-05-03", "seconds": 5400 }], "adjustment": null }""",
            "commentPins.json" to """[{ "_id": "allChannels:video:watched0001", "commentIds": ["comment-1"] }]""",
            "profile-data/0/history.json" to """
                [{ "videoId": "watched0003", "title": "Only for kids", "author": "First channel", "authorId": "UC0000000000000000000001", "published": 1760000000000, "description": "", "viewCount": 1, "lengthSeconds": 60, "watchProgress": 10, "timeWatched": 1770000000000, "isLive": false, "type": "video" }]
            """,
        )
    }
}
