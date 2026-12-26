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
        for (String id : new String[] { "savedshort1", "brokenshort", "newshort001", "oldshort001", "oldshort002" }) {
            videos.put(new JSONObject().put("videoId", id).put("published", 0));
        }
        List<String> requested = new ArrayList<>();
        AutomaticThumbnails.fillShortDates(videos, 1_000_000, id -> id.equals("savedshort1"), id -> {
            requested.add(id);
            if (id.startsWith("broken")) throw new IOException("No publication date for " + id);
            return id.startsWith("new") ? 1_500L : 500L;
        });
        // Saved Shorts need no date, one without a date leaves the others, and the list is newest first.
        assertEquals(List.of("brokenshort", "newshort001", "oldshort001"), requested);
        assertEquals(0, videos.getJSONObject(1).getLong("published"));
        assertEquals(1_500, videos.getJSONObject(2).getLong("published"));
        assertEquals(0, videos.getJSONObject(4).getLong("published"));

        String html = "var ytInitialPlayerResponse = {\"videoDetails\":{\"videoId\":\"newshort001\"},\"microformat\":{\"playerMicroformatRenderer\":{\"publishDate\":\"2026-11-28T09:00:05-08:00\"}}};";
        assertEquals(java.time.OffsetDateTime.parse("2026-11-28T17:00:05Z").toEpochSecond(), AutomaticThumbnails.parsePublishDate(html, "newshort001"));
        assertEquals(java.time.OffsetDateTime.parse("2026-11-28T00:00:00Z").toEpochSecond(),
            AutomaticThumbnails.parsePublishDate(html.replace("2026-11-28T09:00:05-08:00", "2026-11-28"), "newshort001"));
        assertThrows(IOException.class, () -> AutomaticThumbnails.parsePublishDate(html, "othershort1"));
    }

    @Test public void tellsLowViewRssPremieresFromUploadsBeforeMatching() throws Exception {
        StringBuilder xml = new StringBuilder("<feed xmlns:yt=\"http://www.youtube.com/xml/schemas/2015\" xmlns:media=\"http://search.yahoo.com/mrss/\">");
        for (String[] entry : new String[][] { { "premiere001", "0" }, { "freshupload", "1" }, { "savedvideo1", "0" }, { "popularvid1", "50" }, { "livestream1", "0" } }) {
            xml.append("<entry><yt:videoId>").append(entry[0]).append("</yt:videoId><title>Title</title><published>2026-11-29T10:00:00+00:00</published>")
                .append("<media:group><media:community><media:statistics views=\"").append(entry[1]).append("\"/></media:community></media:group></entry>");
        }
        JSONObject payload = new JSONObject().put("backgroundFormat", "rss").put("text", xml.append("</feed>").toString());
        // Media downloads leave low-view entries to the app, which can look them up.
        assertEquals(1, SubscriptionRefreshDownloadMetadata.forDownloads(payload, 0).getJSONArray("videos").length());
        org.json.JSONArray videos = SubscriptionRefreshDownloadMetadata.forDownloads(payload, 0, true).getJSONArray("videos");
        assertEquals(5, videos.length());

        JSONObject rule = new JSONObject().put("enabledAt", 1_000).put("includeVideos", true);
        List<String> requested = new ArrayList<>();
        AutomaticThumbnails.classifyLowViews(videos, rule, id -> id.equals("savedvideo1"), id -> {
            requested.add(id);
            if (id.equals("premiere001")) return "{\"videoDetails\":{\"isUpcoming\": true}}";
            return id.equals("livestream1") ? "{\"microformat\":{\"playerMicroformatRenderer\":{\"liveBroadcastDetails\":{\"isLiveNow\":true}}}}" : "{\"videoDetails\":{}}";
        });
        assertEquals(List.of("premiere001", "freshupload", "livestream1"), requested);
        long now = java.time.Instant.parse("2026-11-29T12:00:00Z").toEpochMilli();
        // A rule for videos only leaves out the premiere and the live stream, and saves the upload.
        assertFalse(AutomaticThumbnails.matches(videos.getJSONObject(0), "videos", rule, now));
        assertTrue(AutomaticThumbnails.matches(videos.getJSONObject(1), "videos", rule, now));
        assertFalse(AutomaticThumbnails.matches(videos.getJSONObject(4), "videos", rule, now));
        assertTrue(videos.getJSONObject(2).optBoolean("lowViews"));

        // A rule that takes both needs no lookup.
        org.json.JSONArray both = SubscriptionRefreshDownloadMetadata.forDownloads(payload, 0, true).getJSONArray("videos");
        AutomaticThumbnails.classifyLowViews(both, new JSONObject(rule.toString()).put("includeLivestreams", true), id -> false, id -> {
            throw new AssertionError("Looked up " + id);
        });
        assertFalse(both.getJSONObject(0).optBoolean("lowViews"));
    }

    @Test public void skipsYouTubesPlaceholderForMissingSizes() throws Exception {
        List<String> requested = new ArrayList<>();
        AutomaticThumbnails.Image image = AutomaticThumbnails.fetchLargest(ThumbnailFileName.urls("https://i.ytimg.com", "jNQXAC9IVRw"), url -> {
            requested.add(url);
            if (url.contains("maxresdefault")) return new AutomaticThumbnails.Image(new byte[0], "image/jpeg", 120, 90);
            if (url.contains("sddefault")) throw new IOException("HTTP 404");
            return new AutomaticThumbnails.Image(new byte[] { 1 }, "image/jpeg", 480, 360);
        });
        assertEquals(480, image.width());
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
