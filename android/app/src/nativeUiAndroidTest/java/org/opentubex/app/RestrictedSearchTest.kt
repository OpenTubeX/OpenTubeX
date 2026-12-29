package org.opentubex.app

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test

/** YouTube only tells signed-in users what a search for a restricted topic finds. */
class RestrictedSearchTest {
    @get:Rule internal val app = NativeApp()

    @Test fun theSavedCookiesFindWhatYouTubeHides() {
        app.network.answer("/youtubei/v1/search", """
            { "contents": { "twoColumnSearchResultsRenderer": { "primaryContents": { "sectionListRenderer": { "contents": [{ "itemSectionRenderer": { "contents": [
                { "backgroundPromoRenderer": { "title": { "simpleText": "$NOTICE" }, "bodyText": { "simpleText": "Sample reason" }, "ctaButton": { "buttonRenderer": { "navigationEndpoint": { "signInEndpoint": {} } } } } }
            ] } }] } } } } }
        """)
        // The first search fails.
        app.network.plugins["YtDlp.extract"] = """(searches => options => {
            window.searches = searches
            if (searches.push(options) === 1) throw new Error('Sample failure')
            return { stdout: JSON.stringify({ entries: [{ id: 'restricted1', title: '$TITLE' }] }), stderr: '' }
        })([])"""
        app.launch()
        val retry = label("Video.Try With Configured Cookies")
        app.set("ytDlpPlaybackAuthMode", "file")
        app.open(SEARCH)
        app.screen.waitFor(NOTICE)
        app.screen.waitFor(label("Video.Configure Restricted Playback Cookies Hint"))
        assertFalse("There are no cookies to try", app.screen.isShown(retry))

        app.set("ytDlpPlaybackCookiesPath", COOKIES)
        app.screen.waitFor(retry)
        app.set("showFamilyFriendlyOnly", true)
        app.screen.waitUntilGone(retry)
        app.set("showFamilyFriendlyOnly", false)
        app.screen.click(retry)
        app.screen.waitFor(label("Search Filters.Cookie Search Failed"))
        app.screen.click(retry)
        app.screen.waitFor(TITLE)
        app.screen.waitUntilGone(NOTICE)

        val searches = app.script("window.searches") as JsonArray
        assertEquals(listOf(COOKIES, COOKIES), searches.map { it.jsonObject["cookies"]!!.jsonPrimitive.content })
        val arguments = JSONArray(searches.last().jsonObject["args"]!!.jsonArray.toString())
        assertEquals("yt-dlp gets all of the search", arguments.toString(), JSONArray(YtDlpArguments.validate(arguments)).toString())

        app.open("/history")
        app.open(SEARCH)
        app.screen.waitFor(NOTICE)
        assertFalse("What the cookies found is not kept for other searches", app.screen.isShown(TITLE))
    }

    private companion object {
        const val SEARCH = "/search/restricted%20sample"
        const val NOTICE = "Confirm your age"
        const val TITLE = "Restricted video"
        const val COOKIES = "/private/sample-cookies.txt"
    }
}
