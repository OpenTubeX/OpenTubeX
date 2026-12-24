package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.appwidget.AppWidgetHost;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.os.Process;

import android.webkit.WebView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.FileInputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

@RunWith(AndroidJUnit4.class)
public class HomeWidgetsTest {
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
                "author: 'jawed', lengthSeconds: 19, watchProgress: 7.5, timeWatched: Date.now(), isWatched: false, type: 'video' })");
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
            assertEquals("https://www.youtube.com/watch?v=jNQXAC9IVRw&t=7s", intent.getDataString());
            context.startActivity(intent);
            await(scenario, "location.hash.startsWith('#/watch/jNQXAC9IVRw') && location.hash.includes('timestamp=7')");

            // The watch page saves its video to history, so leave it first.
            evaluate(scenario, "location.hash = '#/subscriptions'");
            await(scenario, "location.hash === '#/subscriptions'");
            evaluate(scenario, "void " + STORE + ".dispatch('removeFromHistory', 'jNQXAC9IVRw')");
            awaitFirstVideo(context, null);
        }
    }

    @Test
    public void dataWithoutAWidgetWaitsWhileTheAppIsOpenButNotOnceItIsCleared() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        Map<String, Long> saved = HomeWidgets.watchTime(context);
        try {
            HomeWidgets.setWatchTime(context, Map.of());
            AppVisibility.setVisible(true);
            HomeWidgets.setWatchTime(context, Map.of("2026-03-03", 10L));
            assertEquals("it waits for a widget", Map.of(), HomeWidgets.watchTime(context));
            HomeWidgets.saveWaiting().join();
            assertEquals(Map.of("2026-03-03", 10L), HomeWidgets.watchTime(context));

            HomeWidgets.setWatchTime(context, Map.of("2026-03-03", 20L));
            HomeWidgets.setWatchTime(context, Map.of());
            assertEquals("cleared statistics are deleted at once", Map.of(), HomeWidgets.watchTime(context));
            HomeWidgets.saveWaiting().join();
            assertEquals("and don't come back", Map.of(), HomeWidgets.watchTime(context));

            // As when the app leaves the screen, after which the renderer can send a last change
            AppVisibility.setVisible(false);
            HomeWidgets.saveWaiting().join();
            HomeWidgets.setWatchTime(context, Map.of("2026-03-03", 30L));
            assertEquals("the hidden app saves right away", Map.of("2026-03-03", 30L), HomeWidgets.watchTime(context));
            HomeWidgets.setWatchTime(context, Map.of("2026-03-03", 31L));
            assertEquals("but only once a minute", Map.of("2026-03-03", 30L), HomeWidgets.watchTime(context));
        } finally {
            HomeWidgets.setWatchTime(context, saved);
            AppVisibility.setVisible(false);
            HomeWidgets.saveWaiting().join();
        }
    }

    @Test
    public void aWidgetIsDrawnAgainWhenItsDataIsStoredMeanwhile() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        Map<String, Long> saved = HomeWidgets.watchTime(context);
        List<Map<String, Long>> drawn = new ArrayList<>();
        try {
            HomeWidgets.setWatchTime(context, Map.of("2026-03-03", 10L));
            HomeWidgets.saveWaiting().join();
            HomeWidgets.draw(() -> {
                Map<String, Long> read = HomeWidgets.watchTime(context);
                // Newer data is stored, and drawn by its own thread, before this drawing shows
                if (drawn.isEmpty()) HomeWidgets.setWatchTime(context, Map.of());
                drawn.add(read);
            });
            assertEquals("the older data is never drawn last", List.of(Map.of("2026-03-03", 10L), Map.of()), drawn);
        } finally {
            HomeWidgets.setWatchTime(context, saved);
            HomeWidgets.saveWaiting().join();
        }
    }

    @Test
    public void storedVideosAreValidatedAndLimited() throws Exception {
        JSONArray videos = new JSONArray()
            .put(new JSONObject().put("videoId", "../../files").put("title", "Path"))
            .put(new JSONObject().put("videoId", "jNQXAC9IVRw").put("thumbnail", "http://i.ytimg.com/vi/jNQXAC9IVRw/mqdefault.jpg"))
            .put(new JSONObject().put("videoId", "dQw4w9WgXcQ").put("thumbnail", "https://127.0.0.1/thumbnail.jpg"));
        for (int index = 0; index < 5; index++) videos.put(new JSONObject().put("videoId", "aaaaaaaaaa" + index));
        List<HomeWidgets.Video> parsed = HomeWidgets.parse(videos);
        assertEquals(HomeWidgets.MAX_VIDEOS, parsed.size());
        assertEquals("jNQXAC9IVRw", parsed.get(0).id());
        assertEquals("Thumbnails require HTTPS", "", parsed.get(0).thumbnail());
        assertEquals("Thumbnails must not target the device's network", "", parsed.get(1).thumbnail());
    }

    @Test
    public void callsAfterDestroyAreRejected() throws Exception {
        HomeWidgetsPlugin plugin = new HomeWidgetsPlugin();
        // Capacitor can still deliver a call the renderer sent while the activity was being destroyed.
        plugin.handleOnDestroy();
        CompletableFuture<String> rejection = new CompletableFuture<>();
        plugin.setWatchTime(new PluginCall(null, "HomeWidgets", "test", "setWatchTime", new JSObject()) {
            @Override public void resolve() { rejection.completeExceptionally(new AssertionError("resolved")); }
            @Override public void reject(String message) { rejection.complete(message); }
        });
        assertEquals("The app is closing", rejection.get(5, TimeUnit.SECONDS));
    }

    @Test
    public void storedDownloadsAndWatchTimeAreValidated() throws Exception {
        JSONArray downloads = new JSONArray()
            .put(new JSONObject().put("id", -1).put("title", "Invalid"))
            .put(new JSONObject().put("id", 7).put("title", "Download").put("thumbnail", "http://i.ytimg.com/vi/jNQXAC9IVRw/mqdefault.jpg"));
        List<HomeWidgets.Download> parsed = HomeWidgets.parseDownloads(downloads);
        assertEquals(1, parsed.size());
        assertEquals(7, parsed.get(0).id());
        assertEquals("Thumbnails require HTTPS", "", parsed.get(0).thumbnail());

        Map<String, Long> days = HomeWidgets.parseWatchTime(new JSONObject()
            .put("2026-03-03", 90).put("../../files", 10).put("2026-03-02", -5).put("2026-03-01", "x"));
        assertEquals(Map.of("2026-03-03", 90L), days);
    }

    @Test
    public void quickAccessKeepsEachWidgetsValidPages() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        int id = 987654;
        try {
            assertEquals(HomeWidgets.DEFAULT_QUICK_ACCESS_PAGES, HomeWidgets.quickAccessPages(context, id));
            HomeWidgets.setQuickAccessPages(context, id, List.of(HomeWidgets.Page.HISTORY, HomeWidgets.Page.SEARCH));
            assertEquals(List.of(HomeWidgets.Page.HISTORY, HomeWidgets.Page.SEARCH), HomeWidgets.quickAccessPages(context, id));
            assertEquals(HomeWidgets.DEFAULT_QUICK_ACCESS_PAGES, HomeWidgets.quickAccessPages(context, id + 1));
        } finally {
            HomeWidgets.removeQuickAccessPages(context, new int[] { id });
        }
        assertEquals(HomeWidgets.DEFAULT_QUICK_ACCESS_PAGES, HomeWidgets.quickAccessPages(context, id));

        // A restore can give one widget the old ID of another.
        try {
            HomeWidgets.setQuickAccessPages(context, id, List.of(HomeWidgets.Page.HISTORY));
            HomeWidgets.setQuickAccessPages(context, id + 1, List.of(HomeWidgets.Page.PLAYLISTS));
            new QuickAccessWidgetProvider().onRestored(context, new int[] { id, id + 1 }, new int[] { id + 1, id + 2 });
            assertEquals(List.of(HomeWidgets.Page.HISTORY), HomeWidgets.quickAccessPages(context, id + 1));
            assertEquals(List.of(HomeWidgets.Page.PLAYLISTS), HomeWidgets.quickAccessPages(context, id + 2));
            assertEquals(HomeWidgets.DEFAULT_QUICK_ACCESS_PAGES, HomeWidgets.quickAccessPages(context, id));
        } finally {
            HomeWidgets.removeQuickAccessPages(context, new int[] { id, id + 1, id + 2 });
        }
    }

    @Test
    public void rowsFollowTheWidgetHeight() {
        assertEquals(2, HomeWidgets.rows(null));
        assertEquals(1, HomeWidgets.rows(height(110)));
        assertEquals(2, HomeWidgets.rows(height(180)));
        assertEquals(HomeWidgets.MAX_VIDEOS, HomeWidgets.rows(height(800)));
    }

    /** Puts a widget on a home screen of this test. */
    private static void addWidget(Context context, AppWidgetHost host, Class<?> provider) throws Exception {
        try (ParcelFileDescriptor output = InstrumentationRegistry.getInstrumentation().getUiAutomation()
                .executeShellCommand("appwidget grantbind --package " + context.getPackageName() + " --user " + Process.myUid() / 100000);
             FileInputStream input = new FileInputStream(output.getFileDescriptor())) {
            while (input.read() != -1) {} // Until the command ends
        }
        assertTrue(AppWidgetManager.getInstance(context)
            .bindAppWidgetIdIfAllowed(host.allocateAppWidgetId(), new ComponentName(context, provider)));
    }

    private static void skipTutorial(ActivityScenario<MainActivity> scenario) throws Exception {
        AtomicReference<WebView> view = new AtomicReference<>();
        scenario.onActivity(activity -> view.set(activity.getBridge().getWebView()));
        TutorialTestHelper.dismissIfPending(view.get());
    }

    private static Bundle height(int dp) {
        Bundle options = new Bundle();
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, dp);
        return options;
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
        long deadline = System.currentTimeMillis() + 45000;
        String actual = null;
        while (System.currentTimeMillis() < deadline) {
            // A starved software-GPU emulator can hold the UI thread, which
            // delivers the reply, for longer than one evaluation's budget.
            actual = evaluate(scenario, "!!(" + expression + ")", Math.max(15000, deadline - System.currentTimeMillis()));
            if ("true".equals(actual)) return;
            Thread.sleep(100);
        }
        assertEquals(expression, "true", actual);
    }

    private static String evaluate(ActivityScenario<MainActivity> scenario, String expression) throws Exception {
        return evaluate(scenario, expression, 15000);
    }

    private static String evaluate(ActivityScenario<MainActivity> scenario, String expression, long timeoutMs) throws Exception {
        CountDownLatch evaluated = new CountDownLatch(1);
        AtomicReference<String> result = new AtomicReference<>();
        scenario.onActivity(activity -> activity.getBridge().getWebView().evaluateJavascript(expression, value -> {
            result.set(value);
            evaluated.countDown();
        }));
        assertTrue("WebView responded", evaluated.await(timeoutMs, TimeUnit.MILLISECONDS));
        return result.get();
    }
}
