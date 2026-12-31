package org.opentubex.app

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

/**
 * An Invidious server of the user, which answers nobody without the password. The core asks it for videos and channels,
 * and [server] has its pictures and streams.
 */
internal class TestInstance(private val app: NativeApp, private val server: TestServer) {
    private val answers = HashMap<String, JsonObject>()

    init {
        app.network.answer { request ->
            if (!request.url.startsWith("$URL/")) return@answer null
            if (request.headers.entries.none { it.key.equals("authorization", true) && it.value == AUTHORIZATION }) return@answer TestNetwork.Answer("{}", status = 401)
            answers[request.url.removePrefix(URL).substringBefore('?')]?.let { TestNetwork.Answer(it.toString()) } ?: TestNetwork.Answer("{}", status = 404)
        }
    }

    /** Asks this server instead of YouTube from now on. Call it once the app runs. */
    fun use() {
        app.set("backendFallback", false)
        app.set("backendPreference", "invidious")
        app.core { callRaw("settings.useInvidiousInstance", buildJsonObject { put("address", URL.replace("://", "://viewer:secret@")) }) }
    }

    /** A video of 30 seconds, which plays from one file. A [projection] other than RECTANGULAR makes it a panorama, and [related] ones make its page long. */
    fun addVideo(id: String, title: String, projection: String = "RECTANGULAR", related: Int = 0) {
        server.add("$URL/stream/$id.mp4", TestServer.media("demo.webm"), "video/mp4")
        answers["/api/v1/videos/$id"] = answer {
            put("videoId", id)
            put("title", title)
            put("lengthSeconds", 30)
            putJsonArray("videoThumbnails") { addJsonObject { put("url", "/vi/$id/hqdefault.jpg"); put("width", 480); put("height", 360) } }
            putJsonArray("formatStreams") {
                addJsonObject {
                    put("itag", 18); put("type", "video/mp4; codecs=\"avc1, mp4a.40.2\""); put("url", "$URL/stream/$id.mp4")
                    put("size", "640x360"); put("qualityLabel", "360p"); put("fps", 30); put("bitrate", "200000"); put("projectionType", projection)
                }
            }
            putJsonArray("recommendedVideos") {
                for (number in 1..related) addJsonObject {
                    put("videoId", "related%04d".format(number)); put("title", "Related video $number"); put("author", "Sample channel"); put("authorId", "UC0000000000000000000000")
                    put("lengthSeconds", 30); put("viewCount", 1); put("viewCountText", "1"); putJsonArray("videoThumbnails") {}
                }
            }
            // The page also makes a manifest of the separate tracks.
            putJsonArray("adaptiveFormats") {
                addJsonObject {
                    put("itag", 140); put("type", "audio/mp4; codecs=\"mp4a.40.2\""); put("url", "$URL/stream/audio.m4a?expire=4102444800&dur=30"); put("bitrate", "128000")
                    put("init", "0-700"); put("index", "701-800"); put("audioQuality", "AUDIO_QUALITY_MEDIUM"); put("audioSampleRate", "48000"); put("audioChannels", 2)
                }
            }
        }
    }

    /** A channel without videos, whose avatar and banner come from YouTube, which the server stands in for. */
    fun addChannel(id: String, name: String) {
        answers["/api/v1/channels/$id"] = answer {
            put("author", name)
            put("authorId", id)
            putJsonArray("authorThumbnails") { addJsonObject { put("url", "https://yt3.ggpht.com/avatar"); put("width", 176); put("height", 176) } }
            putJsonArray("authorBanners") { addJsonObject { put("url", "https://yt3.ggpht.com/banner"); put("width", 1060); put("height", 175) } }
        }
        for (picture in listOf("avatar", "banner")) server.add("$URL/ggpht/$picture", TestServer.media("avatar.png"), "image/png", AUTHORIZATION)
    }

    /** With everything that the app expects of a video or channel. */
    private fun answer(more: JsonObjectBuilder.() -> Unit) = buildJsonObject {
        put("author", "Sample channel"); put("authorId", "UC0000000000000000000000"); put("subCountText", "1"); put("subCount", 1)
        put("viewCount", 1); put("totalViews", 1); put("likeCount", 1); put("dislikeCount", 0); put("paid", false); put("joined", 0); put("published", 1_700_000_000)
        put("genre", "Entertainment"); put("description", ""); put("descriptionHtml", ""); put("premiereTimestamp", 0)
        put("liveNow", false); put("isFamilyFriendly", true); put("isPostLiveDvr", false); put("isListed", true)
        for (list in listOf("keywords", "recommendedVideos", "captions", "authorThumbnails", "authorBanners", "relatedChannels", "videos", "latestVideos", "playlists", "comments")) putJsonArray(list) {}
        putJsonArray("tabs") { add(JsonPrimitive("videos")) }
        more()
    }

    companion object {
        const val URL = "http://invidious.test"
        const val AUTHORIZATION = "Basic dmlld2VyOnNlY3JldA=="
    }
}
