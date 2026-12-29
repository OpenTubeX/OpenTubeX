package org.opentubex.app

import android.app.Notification
import android.app.NotificationManager
import androidx.test.platform.app.InstrumentationRegistry
import java.time.Instant
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.CountDownLatch
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/** Refreshes outlast the interface, as they run in the core or in a worker of Android. */
class SubscriptionRefreshTest {
    @get:Rule(order = 0) internal val device = TestDevice()
    @get:Rule(order = 1) internal val app = NativeApp()
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    /** The first channel has the newest upload. */
    private val published = Instant.now().minusSeconds(3600)
    private val requested = CopyOnWriteArraySet<String>()
    @Volatile private var answers = CountDownLatch(1)

    @After fun answerAll() {
        answers.countDown()
        SubscriptionRefreshCoordinator.snapshot().token?.let { SubscriptionRefreshWorker.finish(context, it) }
    }

    @Test fun aRefreshFinishesAfterTheAppIsClosedAndTheScreenIsOff() {
        startRefresh()
        assertEquals("Nothing to notify about while the app shows it", null, notification())
        app.leave()
        waitUntil("The notification shows the refresh") { notification() != null }
        device.turnScreenOff()
        assertTrue(isCoreRunning)

        answers.countDown()
        waitUntil("The refresh ends", REFRESH_MS) { !SubscriptionRefreshCoordinator.isActive() }
        waitUntil("The core ends") { !isCoreRunning }
        waitUntil("The notification goes") { notification() == null }
        assertEquals("Every channel was asked", CHANNELS.keys, requested)

        device.turnScreenOn()
        requested.clear()
        app.launch()
        app.open(FEED)
        for (channel in CHANNELS.values) app.screen.scrollTo("Upload of $channel")
        assertTrue("The app has them from its last run", requested.isEmpty())
    }

    @Test fun aReopenedAppCancelsTheRefreshAndStartsItAgain() {
        startRefresh()
        app.leave()
        waitUntil("The notification shows the refresh") { notification() != null }

        app.launch()
        app.open(FEED)
        app.screen.waitFor(label("Feed.Cancel Refresh"))
        waitUntil("The app itself shows it now") { notification() == null }
        app.screen.click(label("Feed.Cancel Refresh"))
        app.screen.waitFor(refreshLabel)
        waitUntil("The refresh ends") { !SubscriptionRefreshCoordinator.isActive() }

        answers.countDown()
        app.dismissToasts()
        app.screen.click(refreshLabel)
        app.screen.waitFor("Upload of ${CHANNELS.values.first()}", REFRESH_MS)
        app.close()
    }

    @Test fun theNotificationCancelsTheRefreshOfTheClosedApp() {
        startRefresh()
        app.leave()
        waitUntil("The notification shows the refresh") { notification() != null }
        notification()!!.actions.single().actionIntent.send()
        waitUntil("The core ends") { !isCoreRunning }
        waitUntil("The notification goes") { notification() == null }
        assertTrue(!SubscriptionRefreshCoordinator.isActive())

        app.launch()
        app.open(FEED)
        app.screen.waitFor(refreshLabel)
    }

    @Test fun theAppFollowsAndCancelsARefreshOfAndroid() {
        app.launch()
        app.library.addSubscriptions(CHANNELS)
        app.set("fetchSubscriptionsAutomatically", false)
        app.close()
        // What SubscriptionRefreshWorker does while it runs.
        val token = "scheduled"
        assertTrue(SubscriptionRefreshCoordinator.begin(token))
        SubscriptionRefreshCoordinator.update(token, "videos", 42)
        app.launch()
        app.open(FEED)
        app.screen.waitFor(label("Feed.Cancel Refresh"))

        val (id, name) = CHANNELS.entries.first()
        val video = JSONObject(mapOf("videoId" to "scheduled01", "title" to "Upload of $name", "author" to name, "authorId" to id, "published" to System.currentTimeMillis(), "lengthSeconds" to 120, "viewCount" to 100, "type" to "video"))
        val payload = SubscriptionRefreshResultStore.ChannelPayload(id, JSONObject().put("backgroundFormat", "entries").put("entries", JSONArray().put(video)))
        SubscriptionRefreshResultStore.writeChannel(context, "allChannels", "videos", payload, System.currentTimeMillis())
        SubscriptionRefreshCoordinator.setProgress(token, 73)
        app.screen.waitFor("Upload of $name")
        assertTrue("The upload shows before the refresh ends", SubscriptionRefreshCoordinator.isCurrent(token))

        app.screen.click(label("Feed.Cancel Refresh"))
        waitUntil("The worker learns of it") { SubscriptionRefreshCoordinator.isCancelled(token) }
        SubscriptionRefreshWorker.finish(context, token)
        app.screen.waitFor(refreshLabel)
    }

    /** Refreshes the videos of all channels, whose answers wait for [answers]. */
    private fun startRefresh() {
        app.network.answer { request ->
            val id = request.url.substringAfter("/feeds/videos.xml?playlist_id=UULF", "").takeIf(String::isNotEmpty)?.let { "UC$it" } ?: return@answer null
            requested += id
            answers.await()
            TestNetwork.Answer(feed(id, CHANNELS.getValue(id)), "text/xml")
        }
        app.launch()
        app.library.addSubscriptions(CHANNELS)
        app.set("fetchSubscriptionsAutomatically", false)
        app.set("useRssFeeds", true)
        app.open(FEED)
        app.screen.click(refreshLabel)
        waitUntil("The refresh asks for a channel") { requested.isNotEmpty() }
        app.screen.waitFor(label("Feed.Cancel Refresh"))
    }

    private val refreshLabel get() = label("Feed.Refresh Feed", "subscriptionName" to label("Global.Videos"))

    private fun notification(): Notification? = context.getSystemService(NotificationManager::class.java).activeNotifications
        .find { it.id == SubscriptionRefreshNotification.NOTIFICATION_ID }?.notification

    private fun feed(id: String, name: String) = """
        <?xml version="1.0" encoding="UTF-8"?>
        <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
          <author><name>$name</name></author>
          <entry>
            <yt:videoId>${id.takeLast(11)}</yt:videoId>
            <title>Upload of $name</title>
            <link rel="alternate" href="https://www.youtube.com/watch?v=${id.takeLast(11)}"/>
            <published>${published.minusSeconds(60L * CHANNELS.keys.indexOf(id))}</published>
            <media:group><media:community><media:statistics views="1234"/></media:community></media:group>
          </entry>
        </feed>
    """.trimIndent()

    private companion object {
        const val FEED = "/subscriptions?tab=videos"
        const val REFRESH_MS = 120_000L
        /** More than the app asks for at once. */
        val CHANNELS = (1..12).associate { "UC" + "$it".padStart(22, '0') to "Channel $it" }
    }
}
