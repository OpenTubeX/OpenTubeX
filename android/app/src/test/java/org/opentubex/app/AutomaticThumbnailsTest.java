package org.opentubex.app;

import static org.junit.Assert.*;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;
import org.junit.Test;

public class AutomaticThumbnailsTest {
    @Test public void savesUploadsPublishedSinceThumbnailsWereTurnedOn() throws Exception {
        JSONObject rule = new JSONObject().put("enabledAt", 1_000_000).put("includeVideos", true).put("includeLivestreams", true)
            .put("minDurationSeconds", 60);
        JSONObject video = new JSONObject().put("videoId", "jNQXAC9IVRw").put("published", 1001).put("lengthSeconds", 120);
        assertTrue(AutomaticThumbnails.matches(video, "videos", rule, 2_000_000));
        assertFalse(AutomaticThumbnails.matches(new JSONObject(video.toString()).put("published", 999), "videos", rule, 2_000_000));
        // Duration filters skip unknown durations, which media downloads leave to yt-dlp.
        assertFalse(AutomaticThumbnails.matches(new JSONObject(video.toString()).put("lengthSeconds", 0), "videos", rule, 2_000_000));
        assertTrue(YtDlpAutomaticDownloads.matches(new JSONObject(video.toString()).put("lengthSeconds", 0), "videos", rule, 2_000_000));
        // Upcoming streams already have a thumbnail.
        JSONObject upcoming = new JSONObject(video.toString()).put("isUpcoming", true);
        assertTrue(AutomaticThumbnails.matches(upcoming, "videos", rule, 2_000_000));
        assertFalse(YtDlpAutomaticDownloads.matches(upcoming, "videos", rule, 2_000_000));
        // Lockups give upcoming streams no date, and they are newer than any rule.
        assertTrue(AutomaticThumbnails.matches(new JSONObject(upcoming.toString()).put("published", 0), "videos", rule, 2_000_000));
        assertFalse(AutomaticThumbnails.matches(new JSONObject(video.toString()).put("published", 0), "videos", rule, 2_000_000));
        assertFalse(AutomaticThumbnails.matches(video, "videos", new JSONObject(rule.toString()).put("enabledAt", 0), 2_000_000));
    }

    @Test public void datesNewShortsFromTheirWatchPagesUntilAnOlderOne() throws Exception {
        org.json.JSONArray videos = new org.json.JSONArray();
        for (String id : new String[] { "savedshort1", "newshort001", "oldshort001", "oldshort002" }) {
            videos.put(new JSONObject().put("videoId", id).put("published", 0));
        }
        List<String> requested = new ArrayList<>();
        AutomaticThumbnails.fillShortDates(videos, 1_000_000, id -> id.equals("savedshort1"), id -> {
            requested.add(id);
            return id.startsWith("new") ? 1_500 : 500;
        });
        // Saved Shorts need no date, and the list is newest first.
        assertEquals(List.of("newshort001", "oldshort001"), requested);
        assertEquals(1_500, videos.getJSONObject(1).getLong("published"));
        assertEquals(0, videos.getJSONObject(3).getLong("published"));

        String html = "var ytInitialPlayerResponse = {\"videoDetails\":{\"videoId\":\"newshort001\"},\"microformat\":{\"playerMicroformatRenderer\":{\"publishDate\":\"2026-11-28T09:00:05-08:00\"}}};";
        assertEquals(java.time.OffsetDateTime.parse("2026-11-28T17:00:05Z").toEpochSecond(), AutomaticThumbnails.parsePublishDate(html, "newshort001"));
        assertEquals(java.time.OffsetDateTime.parse("2026-11-28T00:00:00Z").toEpochSecond(),
            AutomaticThumbnails.parsePublishDate(html.replace("2026-11-28T09:00:05-08:00", "2026-11-28"), "newshort001"));
        assertThrows(IOException.class, () -> AutomaticThumbnails.parsePublishDate(html, "othershort1"));
    }

    @Test public void skipsYouTubesPlaceholderForMissingSizes() throws Exception {
        List<String> requested = new ArrayList<>();
        AutomaticThumbnails.Image image = AutomaticThumbnails.fetchLargest(ThumbnailFileName.urls("https://i.ytimg.com", "jNQXAC9IVRw"), url -> {
            requested.add(url);
            if (url.contains("maxresdefault")) return new AutomaticThumbnails.Image(new byte[0], "image/jpeg", 120, 90);
            if (url.contains("sddefault")) throw new IOException("HTTP 404");
            return new AutomaticThumbnails.Image(new byte[] { 1 }, "image/jpeg", 480, 360);
        });
        assertEquals(480, image.width);
        assertEquals(3, requested.size());
        assertTrue(requested.get(2).endsWith("/vi/jNQXAC9IVRw/hqdefault.jpg"));
    }

    @Test public void sendsCredentialsOnlyToTheConfiguredInstance() {
        assertTrue(AutomaticThumbnails.sameInstance("https://invidious.example/vi/jNQXAC9IVRw/hqdefault.jpg", "https://invidious.example"));
        assertTrue(AutomaticThumbnails.sameInstance("https://invidious.example:443/base/vi/x.jpg", "https://invidious.example/base/"));
        assertFalse(AutomaticThumbnails.sameInstance("https://invidious.example/other/vi/x.jpg", "https://invidious.example/base"));
        assertFalse(AutomaticThumbnails.sameInstance("https://i.ytimg.com/vi/jNQXAC9IVRw/hqdefault.jpg", "https://invidious.example"));
        assertFalse(AutomaticThumbnails.sameInstance("http://invidious.example/vi/x.jpg", "https://invidious.example"));
        assertFalse(AutomaticThumbnails.sameInstance("https://invidious.example/vi/x.jpg", ""));
    }
}
