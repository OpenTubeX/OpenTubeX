package org.opentubex.app

import java.util.concurrent.atomic.AtomicInteger
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class VideoCommentsTest {
    @get:Rule internal val app = NativeApp()

    private enum class Answer { Comments, Nothing, Failure }

    @Volatile private var answer = Answer.Comments
    private val requests = AtomicInteger()

    private fun comments(): TestNetwork.Answer {
        requests.incrementAndGet()
        val comments = if (answer == Answer.Nothing) "" else (1..3).joinToString {
            """{ "commentId": "comment$it", "author": "@sample$it", "authorId": "UC000000000000000000000$it", "authorThumbnails": [], "content": "Sample comment $it", "contentHtml": "Sample comment $it", "likeCount": 1, "published": 1700000000 }"""
        }
        return if (answer == Answer.Failure) TestNetwork.Answer("""{ "error": "Try again" }""", status = 500)
        else TestNetwork.Answer("""{ "videoId": "localvideo1", "commentCount": 3, "comments": [$comments] }""")
    }

    @Test fun commentsOfARestoredTabLoadAgainWhenAsked() {
        val route = app.player.addDownload()
        app.launch()
        app.set("backendPreference", "invidious")
        app.set("defaultInvidiousInstance", "https://instance.example")
        app.set("autoplayVideos", false)
        app.network.answer("instance.example/api/v1/videos/localvideo1", VIDEO)
        app.network.answer { request -> if ("instance.example/api/v1/comments/localvideo1" in request.url) comments() else null }
        app.open(route)
        waitUntil("The app keeps the tab") { app.route == route }
        app.restart()

        assertEquals("The tab comes back", route, app.route)
        val title = label("Comments.Comments")
        // With its author.
        app.screen.waitFor("The first comment", timeoutMs = 60_000) { it.text?.endsWith("Sample comment 1") == true }
        // Below the bars of a small display.
        app.screen.scrollTo(title)
        app.screen.click(title)
        app.screen.waitFor("Sample comment 3")

        val reload = label("Comments.Reload Comments")
        val load = label("Comments.Click to View Comments")
        answer = Answer.Failure
        val before = requests.get()
        app.screen.click(reload)
        app.screen.waitFor(load)
        assertEquals("A failure waits for the viewer", before + 1, requests.get())
        app.dismissToasts()
        answer = Answer.Nothing
        app.screen.click(load)
        app.screen.waitFor(label("Comments.There are no comments available for this video"))
        answer = Answer.Comments
        app.screen.click(reload)
        app.screen.waitFor("Sample comment 3")
    }

    private companion object {
        /** What an Invidious instance tells about a video. */
        val VIDEO = """
            {
                "title": "Local test video", "videoId": "localvideo1", "author": "Sample channel", "authorId": "UC0000000000000000000000", "authorThumbnails": [],
                "videoThumbnails": [{ "quality": "maxres", "url": "/vi/localvideo1/maxres.jpg", "width": 1280, "height": 720 }],
                "description": "Sample description", "descriptionHtml": "Sample description", "published": 1700000000, "keywords": [], "genre": "Education",
                "viewCount": 1234, "likeCount": 12, "dislikeCount": 0, "subCountText": "10", "lengthSeconds": 30, "paid": false, "isFamilyFriendly": true, "isListed": true,
                "liveNow": false, "isUpcoming": false, "captions": [], "recommendedVideos": [], "storyboards": [], "formatStreams": [],
                "adaptiveFormats": [{ "itag": "140", "type": "audio/mp4; codecs=\"mp4a.40.2\"", "bitrate": "128000", "init": "0-10", "index": "11-20", "clen": "1000", "lmt": "1", "url": "https://media.example/videoplayback?expire=4000000000" }]
            }
        """.trimIndent()
    }
}
