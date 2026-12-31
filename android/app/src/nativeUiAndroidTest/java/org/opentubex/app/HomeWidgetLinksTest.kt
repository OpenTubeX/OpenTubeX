package org.opentubex.app

import android.appwidget.AppWidgetHost
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.os.Process
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.shell.search.SearchState

/** What leads from the widgets into the app and back. HomeWidgetsTest has the rest. */
class HomeWidgetLinksTest {
    @get:Rule internal val app = NativeApp()
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val host = AppWidgetHost(context, 1)

    @After fun removeWidget() = host.deleteHost()

    @Test fun quickAccessOpensItsPagesInTheClosedAndTheOpenApp() {
        // On a first start, the keyboard of the search would move the introduction away below the tap that closes it.
        app.launch()
        app.close()
        app.launch(page("search"))
        waitUntil("The search opens") { SearchState.isOpen }
        app.screen.back()
        context.startActivity(page("subscriptions"))
        waitUntil("The subscriptions open") { app.route == "/subscriptions" }
        context.startActivity(page("watch-later"))
        waitUntil("Watch Later opens") { app.route == "/playlist/watchLater?playlistType=user" }
        context.startActivity(page("search"))
        waitUntil("The search opens") { SearchState.isOpen }
    }

    @Test fun continueWatchingFollowsTheHistoryAndResumesAtTheSavedPlace() {
        app.launch()
        app.library.addHistory(app.library.videos(1), playlistId = "PLwidget") { 75 }
        // The data waits for a widget.
        FailureDiagnostics.shell("appwidget grantbind --package ${context.packageName} --user ${Process.myUid() / 100_000}")
        assertTrue(AppWidgetManager.getInstance(context).bindAppWidgetIdIfAllowed(host.allocateAppWidgetId(), ComponentName(context, ContinueWatchingWidgetProvider::class.java)))
        waitUntil("The widget shows the video") { HomeWidgets.continueWatching(context).firstOrNull()?.id() == "sample00001" }
        val video = HomeWidgets.continueWatching(context).first()
        assertEquals(listOf<Any>("Sample video 1", 75, 600), listOf<Any>(video.title(), video.progress().toInt(), video.length().toInt()))

        context.startActivity(HomeWidgets.videoIntent(context, video).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        waitUntil("The video opens where it was") { app.route.startsWith("/watch/sample00001") && "timestamp=75" in app.route && "playlistId=PLwidget" in app.route }

        app.open("/history")
        app.screen.longClick("Sample video 1")
        app.screen.click(label("Video.Remove From History"))
        waitUntil("The widget no longer shows the video") { HomeWidgets.continueWatching(context).isEmpty() }
    }

    private fun page(name: String) = HomeWidgets.pageIntent(context, name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
}
