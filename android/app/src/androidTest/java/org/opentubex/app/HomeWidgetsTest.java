package org.opentubex.app;

import static org.junit.Assert.assertEquals;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.os.Bundle;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

@RunWith(AndroidJUnit4.class)
public class HomeWidgetsTest {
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

    private static Bundle height(int dp) {
        Bundle options = new Bundle();
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, dp);
        return options;
    }
}
