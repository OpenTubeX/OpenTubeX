package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.opentubex.app.WebViewTestHelper.awaitValue;
import static org.opentubex.app.WebViewTestHelper.dismissTutorial;
import static org.opentubex.app.WebViewTestHelper.evaluate;
import static org.opentubex.app.WebViewTestHelper.webView;

import android.appwidget.AppWidgetHost;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Process;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.After;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.ArrayList;
import java.util.List;

/** What leads from the widgets into the app and back. HomeWidgetsTest has the rest. */
@RunWith(AndroidJUnit4.class)
public class HomeWidgetsPageTest {
    private final List<AppWidgetHost> hosts = new ArrayList<>();

    @After
    public void removeWidgets() {
        for (AppWidgetHost host : hosts) host.deleteHost();
    }

    private static final String STORE = "document.querySelector('#app')?.__vue_app__?.config.globalProperties.$store";

    @Test
    public void quickAccessOpensItsPagesOnStartupAndInTheRunningApp() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(pageIntent(context, "subscriptions"))) {
            await(scenario, "location.hash === '#/subscriptions'");
            skipTutorial(scenario);
            context.startActivity(pageIntent(context, "watch-later"));
            await(scenario, "location.hash === '#/playlist/watchLater?playlistType=user'");
            context.startActivity(pageIntent(context, "search"));
            await(scenario, "document.activeElement?.closest('.searchInput') != null");
        }
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(pageIntent(context, "search"))) {
            // A cold start opens the link before the top navigation is mounted.
            await(scenario, "document.activeElement?.closest('.searchInput') != null");
        }
    }

    @Test
    public void continueWatchingFollowsHistoryAndResumesAtTheSavedPosition() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            await(scenario, STORE + "?.state.history.continueWatchingRevision > 0");
            skipTutorial(scenario);
            evaluate(scenario, "void " + STORE + ".dispatch('updateHistory', { videoId: 'jNQXAC9IVRw', title: 'Me at the zoo', " +
                "author: 'jawed', lengthSeconds: 19, watchProgress: 7.5, timeWatched: Date.now(), isWatched: false, type: 'video', " +
                "lastViewedPlaylistId: 'PLwidget', lastViewedPlaylistType: 'local' })");
            // The data waits for a widget, so that playback doesn't write it every few seconds.
            // Adding one shows it right away.
            AppWidgetHost host = new AppWidgetHost(context, 1);
            hosts.add(host);
            addWidget(context, host, ContinueWatchingWidgetProvider.class);
            HomeWidgets.Video video = awaitFirstVideo(context, "jNQXAC9IVRw");
            assertEquals("Me at the zoo", video.title());
            assertEquals("jawed", video.author());
            assertEquals(7, video.progress());
            assertEquals(19, video.length());

            Intent intent = HomeWidgets.videoIntent(context, video).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            assertEquals("opentubex://open/video/jNQXAC9IVRw/7", intent.getDataString());
            context.startActivity(intent);
            await(scenario, "location.hash.startsWith('#/watch/jNQXAC9IVRw') && location.hash.includes('timestamp=7') && " +
                "location.hash.includes('playlistId=PLwidget')");

            // The watch page saves its video to history, so leave it first.
            evaluate(scenario, "location.hash = '#/subscriptions'");
            await(scenario, "location.hash === '#/subscriptions'");
            evaluate(scenario, "void " + STORE + ".dispatch('removeFromHistory', 'jNQXAC9IVRw')");
            awaitFirstVideo(context, null);
        }
    }

    /** Puts a widget on a home screen of this test. */
    private static void addWidget(Context context, AppWidgetHost host, Class<?> provider) throws Exception {
        FailureDiagnostics.shell("appwidget grantbind --package " + context.getPackageName() + " --user " + Process.myUid() / 100000);
        assertTrue(AppWidgetManager.getInstance(context)
            .bindAppWidgetIdIfAllowed(host.allocateAppWidgetId(), new ComponentName(context, provider)));
    }

    private static void skipTutorial(ActivityScenario<MainActivity> scenario) throws Exception {
        dismissTutorial(webView(scenario));
    }

    private static Intent pageIntent(Context context, String page) {
        return HomeWidgets.pageIntent(context, page).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    private static HomeWidgets.Video awaitFirstVideo(Context context, String id) throws Exception {
        long deadline = System.currentTimeMillis() + 15000;
        List<HomeWidgets.Video> videos = List.of();
        while (System.currentTimeMillis() < deadline) {
            videos = HomeWidgets.continueWatching(context);
            boolean matching = id == null
                ? videos.stream().noneMatch(video -> video.id().equals("jNQXAC9IVRw"))
                : !videos.isEmpty() && videos.get(0).id().equals(id);
            if (matching) return id == null ? null : videos.get(0);
            Thread.sleep(100);
        }
        throw new AssertionError("Widget videos were not updated: " + videos);
    }

    private static void await(ActivityScenario<MainActivity> scenario, String expression) throws Exception {
        awaitValue(() -> webView(scenario), "!!(" + expression + ")", "true", 45000, null);
    }
}
