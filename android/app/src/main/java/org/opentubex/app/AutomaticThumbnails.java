package org.opentubex.app;

import android.content.Context;
import android.graphics.BitmapFactory;
import android.util.Log;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Saves the thumbnails of uploads that closed-app refreshes find, like the
 * app's automatic thumbnail saving in src/renderer/helpers/thumbnailSaving.js:
 * into the same folder, with the same file names and record. The refresh can't
 * tell which uploads are new in the feed, so it takes those published since
 * thumbnail saving was turned on for the channel (matchesClosedAppThumbnailRule
 * in src/renderer/helpers/automaticDownloadRules.js).
 */
final class AutomaticThumbnails {
    private static final String TAG = "OpenTubeXThumbnails";
    private static final int TIMEOUT_MILLIS = 20_000;
    private static final int MAX_THUMBNAIL_BYTES = 16 * 1024 * 1024;
    // Saves one at a time, without holding up the refresh. One that is lost
    // when Android stops the process is saved by the next refresh.
    private static final ExecutorService SAVING = Executors.newSingleThreadExecutor();

    private AutomaticThumbnails() {}

    /** Loads a thumbnail, for tests without network access. */
    interface Fetcher {
        Image fetch(String url, String authorization) throws IOException;
    }

    static final class Image {
        final byte[] data;
        final String mimeType;
        final int width;
        final int height;

        Image(byte[] data, String mimeType, int width, int height) {
            this.data = data;
            this.mimeType = mimeType;
            this.width = width;
            this.height = height;
        }
    }

    /** Queues the thumbnails that a channel's rule asks for in a fetched feed. */
    static void saveLater(Context context, SubscriptionRefreshConfiguration.Feed feed, String channelId, JSONObject payload) {
        JSONObject channels = feed.thumbnails == null ? null : feed.thumbnails.optJSONObject("channels");
        if (channels == null || channels.optJSONObject(channelId) == null || feed.type.equals("posts")) return;
        JSONArray videos;
        try {
            videos = SubscriptionRefreshDownloadMetadata.forDownloads(payload, System.currentTimeMillis(), true).optJSONArray("videos");
        } catch (Exception error) {
            Log.w(TAG, "Unable to read the uploads for thumbnails", error);
            return;
        }
        if (videos == null) return;
        Context application = context.getApplicationContext();
        JSONObject rule = channels.optJSONObject(channelId).optJSONObject("rule");
        SAVING.execute(() -> {
            SavedThumbnails saved = SavedThumbnails.get(application);
            if (feed.type.equals("shorts") && rule != null && rule.optBoolean("includeShorts")) {
                fillShortDates(videos, rule.optLong("enabledAt"), saved::has, videoId -> {
                    try {
                        return parsePublishDate(fetchWatchPage(videoId), videoId);
                    } catch (IOException error) {
                        Log.w(TAG, "Unable to load the date of Short " + videoId, error);
                        throw error;
                    }
                });
            }
            if (rule != null) classifyLowViews(videos, rule, saved::has, AutomaticThumbnails::fetchWatchPage);
            save(saved, feed.thumbnails, feed.instanceUrl, feed.authorization,
                channelId, feed.type, videos, System.currentTimeMillis(), TimeZone.getDefault(), AutomaticThumbnails::fetch);
        });
    }

    interface SavedCheck {
        boolean has(String videoId) throws IOException;
    }

    /** Loads a Short's publication time in seconds, for tests without network access. */
    interface ShortDates {
        long published(String videoId) throws IOException;
    }

    /**
     * Shorts from the playlist or the Shorts tab have no date, which the rule
     * needs, so this loads them from their watch pages like
     * enrichShortPublicationDates in src/renderer/helpers/api/short-publication.js.
     * The lists are newest first, so it stops at the first Short published
     * before thumbnails were turned on, and skips the ones saved before.
     */
    static void fillShortDates(JSONArray videos, long enabledAtMillis, SavedCheck saved, ShortDates dates) {
        if (enabledAtMillis <= 0) return;
        for (int i = 0; i < videos.length(); i++) {
            JSONObject video = videos.optJSONObject(i);
            if (video == null || video.optLong("published") > 0 || video.optBoolean("isUpcoming")) continue;
            String videoId = video.optString("videoId");
            try {
                if (saved.has(videoId)) continue;
                long published = dates.published(videoId);
                video.put("published", published);
                if (published * 1000 < enabledAtMillis) return;
            } catch (Exception error) {
                // The Short stays undated until a later refresh tries again, and the others still get dates.
            }
        }
    }

    /** Loads a watch page, for tests without network access. */
    interface WatchPages {
        String html(String videoId) throws IOException;
    }

    /**
     * RSS can't tell an upcoming premiere or stream from a new upload while it
     * has zero or one view, so this looks at the watch page like the desktop
     * worker's parseRssUpcomingInfo in src/renderer/helpers/api/feed-rss.js,
     * unless the rule takes both. It marks live streams too, which RSS lists
     * like uploads. Entries that stay unresolved are skipped until a later
     * refresh.
     */
    static void classifyLowViews(JSONArray videos, JSONObject rule, SavedCheck saved, WatchPages pages) {
        boolean takesBoth = rule.optBoolean("includeVideos") && rule.optBoolean("includeLivestreams");
        for (int i = 0; i < videos.length(); i++) {
            JSONObject video = videos.optJSONObject(i);
            if (video == null || !video.optBoolean("lowViews")) continue;
            String videoId = video.optString("videoId");
            try {
                if (saved.has(videoId)) continue;
                if (!takesBoth) {
                    String html = pages.html(videoId);
                    if (UPCOMING.matcher(html).find()) video.put("isUpcoming", true);
                    else if (LIVE.matcher(html).find()) video.put("liveNow", true);
                }
                video.remove("lowViews");
            } catch (Exception error) {
                Log.w(TAG, "Unable to tell whether " + videoId + " is upcoming", error);
            }
        }
    }

    private static final java.util.regex.Pattern UPCOMING = java.util.regex.Pattern.compile("\"isUpcoming\"\\s*:\\s*true");

    private static final java.util.regex.Pattern LIVE = java.util.regex.Pattern.compile("\"isLive(?:Now)?\"\\s*:\\s*true");

    private static final java.util.regex.Pattern PUBLISH_DATE = java.util.regex.Pattern.compile("\"publishDate\"\\s*:\\s*\"([^\"]+)\"");

    /** The publication time in a watch page, in seconds. */
    static long parsePublishDate(String html, String videoId) throws IOException {
        if (html == null || !html.contains("\"videoId\":\"" + videoId + "\"")) throw new IOException("No watch page for " + videoId);
        java.util.regex.Matcher matcher = PUBLISH_DATE.matcher(html);
        if (!matcher.find()) throw new IOException("No publication date for " + videoId);
        String date = matcher.group(1);
        try {
            return java.time.OffsetDateTime.parse(date).toEpochSecond();
        } catch (java.time.format.DateTimeParseException notDateTime) {
            try {
                return java.time.LocalDate.parse(date).atStartOfDay(java.time.ZoneOffset.UTC).toEpochSecond();
            } catch (java.time.format.DateTimeParseException invalid) {
                throw new IOException("Invalid publication date for " + videoId, invalid);
            }
        }
    }

    static String fetchWatchPage(String videoId) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) AndroidProxy.openConnection(
            new URL("https://m.youtube.com/watch?v=" + java.net.URLEncoder.encode(videoId, "UTF-8")));
        connection.setConnectTimeout(TIMEOUT_MILLIS);
        connection.setReadTimeout(TIMEOUT_MILLIS);
        connection.setRequestProperty("Accept-Language", "en");
        // Like the desktop session, skip the consent page that EU requests get. The
        // mobile site is where YouTube redirects this client anyway.
        connection.setRequestProperty("Cookie", "CONSENT=YES+; SOCS=CAI");
        try {
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) throw new IOException("HTTP " + status);
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            try (InputStream input = connection.getInputStream()) {
                byte[] buffer = new byte[64 * 1024];
                for (int read; (read = input.read(buffer)) != -1;) {
                    if (output.size() + read > MAX_THUMBNAIL_BYTES) throw new IOException("Watch page is too large");
                    output.write(buffer, 0, read);
                }
            }
            return output.toString("UTF-8");
        } finally {
            connection.disconnect();
        }
    }

    /** @return how many thumbnails were saved */
    static int save(SavedThumbnails saved, JSONObject thumbnails, String instanceUrl, String authorization,
                    String channelId, String feedType, JSONArray videos, long now, TimeZone zone, Fetcher fetcher) {
        JSONObject channel = thumbnails.optJSONObject("channels") == null ? null : thumbnails.optJSONObject("channels").optJSONObject(channelId);
        JSONObject rule = channel == null ? null : channel.optJSONObject("rule");
        String baseUrl = thumbnails.optString("baseUrl").replaceAll("/+$", "");
        if (rule == null || !baseUrl.matches("https?://.+")) return 0;
        int count = 0;
        for (int i = 0; i < videos.length(); i++) {
            JSONObject video = videos.optJSONObject(i);
            // Unresolved low-view RSS entries may be premieres a rule leaves out.
            if (video == null || video.optBoolean("lowViews") || !matches(video, feedType, rule, now)) continue;
            String videoId = video.optString("videoId");
            try {
                if (saved.has(videoId)) continue;
                String fileName = ThumbnailFileName.parse(
                    thumbnails.optString("pattern", ThumbnailFileName.DEFAULT_PATTERN),
                    ThumbnailFileName.fileDate(video.optLong("published") * 1000, now),
                    zone,
                    videoId,
                    video.optString("title"),
                    // The renderer prefers the video's author, which is the channel in its own feed.
                    channel.optString("name")
                );
                String[] urls = ThumbnailFileName.urls(baseUrl, videoId);
                Image image = fetchLargest(urls, url -> fetcher.fetch(url, sameInstance(url, instanceUrl) ? authorization : null));
                // Every size's URL ends in the same extension.
                String extension = ThumbnailFileName.extension(image.mimeType, urls[0]);
                if (saved.save(videoId, thumbnails.optString("folder"), fileName + "." + extension, image.mimeType, image.data, true) != null) count++;
            } catch (Exception error) {
                // A later refresh tries again.
                Log.w(TAG, "Unable to save the thumbnail of " + videoId, error);
            }
        }
        return count;
    }

    /** Like matchesClosedAppThumbnailRule in src/renderer/helpers/automaticDownloadRules.js */
    static boolean matches(JSONObject video, String source, JSONObject rule, long now) {
        if (rule.optLong("enabledAt") <= 0) return false;
        // An upcoming stream without a parsed date, such as one in a lockup, is newer
        // than any rule, even after the clock moved back.
        if ((video.optBoolean("isUpcoming") || video.optBoolean("premiere")) && video.optLong("published") <= 0) {
            try {
                video = new JSONObject(video.toString()).put("published", Math.max(now, rule.optLong("enabledAt")) / 1000);
            } catch (org.json.JSONException error) {
                return false;
            }
        }
        return YtDlpAutomaticDownloads.matches(video, source, rule, now, true, true);
    }

    interface UrlFetcher {
        Image fetch(String url) throws IOException;
    }

    /** YouTube answers a missing size with a 120x90 placeholder, so this tries the next size. */
    static Image fetchLargest(String[] urls, UrlFetcher fetcher) throws IOException {
        IOException lastError = new IOException("No thumbnail");
        for (int index = 0; index < urls.length; index++) {
            try {
                Image image = fetcher.fetch(urls[index]);
                if (index < urls.length - 1 && image.width == 120 && image.height == 90) {
                    lastError = new IOException("Missing thumbnail size");
                    continue;
                }
                return image;
            } catch (IOException error) {
                lastError = error;
            }
        }
        throw lastError;
    }

    /** Whether a URL belongs to the configured instance, which alone receives its credentials. */
    static boolean sameInstance(String url, String instanceUrl) {
        if (instanceUrl == null || instanceUrl.isEmpty()) return false;
        try {
            URL request = new URL(url);
            URL instance = new URL(instanceUrl);
            if (!request.getProtocol().equals(instance.getProtocol()) || !request.getHost().equalsIgnoreCase(instance.getHost()) ||
                port(request) != port(instance)) return false;
            String path = instance.getPath().replaceAll("/+$", "");
            return path.isEmpty() || request.getPath().equals(path) || request.getPath().startsWith(path + "/");
        } catch (IOException invalid) {
            return false;
        }
    }

    private static int port(URL url) {
        return url.getPort() == -1 ? url.getDefaultPort() : url.getPort();
    }

    /** Loads an image through the app's proxy settings. */
    private static Image fetch(String url, String authorization) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) AndroidProxy.openConnection(new URL(url));
        connection.setConnectTimeout(TIMEOUT_MILLIS);
        connection.setReadTimeout(TIMEOUT_MILLIS);
        // Never forward credentials to a redirect target.
        connection.setInstanceFollowRedirects(authorization == null);
        if (authorization != null) connection.setRequestProperty("Authorization", authorization);
        try {
            int status = connection.getResponseCode();
            String contentType = connection.getContentType();
            String mimeType = contentType == null ? "" : contentType.split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
            if (status < 200 || status >= 300 || !mimeType.startsWith("image/")) throw new IOException("HTTP " + status);
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            try (InputStream input = connection.getInputStream()) {
                byte[] buffer = new byte[16 * 1024];
                for (int read; (read = input.read(buffer)) != -1;) {
                    if (output.size() + read > MAX_THUMBNAIL_BYTES) throw new IOException("Thumbnail is too large");
                    output.write(buffer, 0, read);
                }
            }
            byte[] data = output.toByteArray();
            // Formats Android cannot decode report no size and are saved as they are.
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(data, 0, data.length, bounds);
            return new Image(data, mimeType, bounds.outWidth, bounds.outHeight);
        } finally {
            connection.disconnect();
        }
    }
}
