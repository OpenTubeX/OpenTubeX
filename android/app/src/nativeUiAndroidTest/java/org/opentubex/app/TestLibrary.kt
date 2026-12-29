package org.opentubex.app

import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import org.opentubex.app.core.Core
import org.opentubex.app.shell.overlays.ShellOverlays

/** Puts made-up data in place through the import of the app's own exports, once the app is open. */
internal class TestLibrary(private val app: NativeApp) {
    /** A video for [addHistory] and [addPlaylist]. IDs have 11 characters. */
    class Video(val id: String, val title: String, val channel: String = "Sample channel", val channelId: String = "UC0000000000000000000000", val seconds: Int = 600)

    /** Several videos called "[title] 1" and so on. */
    fun videos(count: Int, title: String = "Sample video") = List(count) { Video("sample" + "${it + 1}".padStart(5, '0'), "$title ${it + 1}") }

    /** Watched one after the other, the first one last, so History lists them in this order. */
    fun addHistory(videos: List<Video>, playlistId: String? = null, progress: (Video) -> Int = { it.seconds / 2 }) {
        val now = System.currentTimeMillis()
        import("history", videos.mapIndexed { index, video ->
            video.toRecord {
                put("published", now - 86_400_000L * 30)
                put("description", "")
                put("viewCount", 1234)
                put("watchProgress", progress(video))
                put("timeWatched", now - 60_000L * (index + 1))
                put("isLive", false)
                put("type", "video")
                if (playlistId != null) put("lastViewedPlaylistId", playlistId)
            }
        })
    }

    fun addPlaylist(name: String, videos: List<Video>) {
        val now = System.currentTimeMillis()
        import("playlists", listOf(buildJsonObject {
            put("playlistName", name)
            putJsonArray("videos") {
                videos.forEachIndexed { index, video ->
                    add(video.toRecord {
                        put("timeAdded", now + index)
                        put("playlistItemId", "item-${video.id}")
                        put("type", "video")
                    })
                }
            }
        }))
    }

    /** The page of a video that goes on with the playlist it is in. */
    fun playlistRoute(playlistName: String, videoId: String): String {
        val playlist = saved("playlists").single { it["playlistName"]?.jsonPrimitive?.content == playlistName }
        return "/watch/$videoId?playlistId=${playlist.getValue("_id").jsonPrimitive.content}&playlistType=user&playlistItemId=item-$videoId"
    }

    /**
     * @param channels their names by their IDs, which start with UC and have 24 characters
     * @param avatar the address of the picture that all of them have
     */
    fun addSubscriptions(channels: Map<String, String>, avatar: String = "") = import("subscriptions", listOf(buildJsonObject {
        put("_id", "allChannels")
        put("name", "All Channels")
        put("bgColor", "#000000")
        put("textColor", "#FFFFFF")
        putJsonArray("subscriptions") {
            for ((id, name) in channels) addJsonObject {
                put("id", id)
                put("name", name)
                put("thumbnail", avatar)
            }
        }
    }))

    private fun Video.toRecord(more: JsonObjectBuilder.() -> Unit) = buildJsonObject {
        put("videoId", id)
        put("title", title)
        put("author", channel)
        put("authorId", channelId)
        put("lengthSeconds", seconds)
        more()
    }

    /** Imports an export of the app, one record per line. [kind] is a `DataKind` of src/nativeCore/api/settingsData.js. */
    fun import(kind: String, records: List<JsonObject>) {
        val file = File(InstrumentationRegistry.getInstrumentation().targetContext.cacheDir, "test-$kind.db")
        file.writeText(records.joinToString("\n"))
        app.dismissToasts()
        app.core {
            callRaw("settings.importData", buildJsonObject {
                put("kind", kind)
                putJsonArray("files") { addJsonObject { put("uri", "file://${file.path}"); put("name", file.name) } }
            })
        }
        // The app tells only in its messages how it went.
        waitUntil("The import of $kind ends") { ShellOverlays.toasts.isNotEmpty() }
        val failure = onMain { ShellOverlays.toasts.find { it.toast.icon == "circle-exclamation" }?.message }
        app.dismissToasts()
        if (failure != null) throw AssertionError("The import of $kind failed: $failure")
        file.delete()
    }

    /** What a playlist really holds in the database, in its order. */
    fun videosOf(playlist: String): List<JsonObject> {
        val rows = app.script(
            """window.Capacitor.nativePromise('LibraryDatabase', 'execute', { name: 'playlists', statements: [[
                "SELECT children.data FROM children JOIN docs ON docs.id = children.parent WHERE json_extract(docs.data, '${"$"}.playlistName') = ? ORDER BY pos", ['$playlist']
            ]] }).then(({ results }) => results[0].flat())""",
        ) as JsonArray
        return rows.map { Core.json.parseToJsonElement(it.jsonPrimitive.content).jsonObject }
    }

    /** The records of a database: `history`, `playlists`, `profiles`, `settings` or another one of LibraryDatabasePlugin. */
    fun saved(database: String): List<JsonObject> {
        val rows = app.script(
            "window.Capacitor.nativePromise('LibraryDatabase', 'execute', { name: '$database', statements: [['SELECT data FROM docs', []]] }).then(({ results }) => results[0].flat())",
        ) as JsonArray
        return rows.map { Core.json.parseToJsonElement(it.jsonPrimitive.content).jsonObject }
    }
}
