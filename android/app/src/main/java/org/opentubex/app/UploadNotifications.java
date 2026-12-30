package org.opentubex.app;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.service.notification.StatusBarNotification;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Android's single source of truth for new-upload notifications, shared by
 * foreground refreshes and scheduled refreshes. Mirrors src/newUploadNotifications.js.
 */
final class UploadNotifications {
    private static final String PREFERENCES = "upload-notifications";
    private static final String CONFIGURATION_KEY = "configuration";
    private static final String STATE_FILE = "upload-notifications.json";
    private static final String SHOWN_FILE = "shown-upload-notifications.json";
    private static final String DISMISSED_FILE = "dismissed-upload-notifications.json";
    private static final String SUPPRESSED_FILE = "suppressed-notifications.json";
    // Videos, streams and shorts can move between these feeds, so their notifications match by ID alone.
    private static final Set<String> VIDEO_FEED_TYPES = Set.of("videos", "shorts", "live");
    static final String EXTRA_FEED_TYPE = "org.opentubex.app.extra.UPLOAD_FEED_TYPE";
    static final String EXTRA_ID = "org.opentubex.app.extra.UPLOAD_ID";
    static final String EXTRA_LIVE = "org.opentubex.app.extra.UPLOAD_LIVE";
    private static final String EXTRA_SCOPE = "org.opentubex.app.extra.UPLOAD_SCOPE";
    private static final String EXTRA_PLAYLIST_ID = "org.opentubex.app.extra.UPLOAD_PLAYLIST_ID";
    private static final String EXTRA_HISTORY = "org.opentubex.app.extra.UPLOAD_HISTORY";
    static final String ACTION_QUEUED = "org.opentubex.app.action.UPLOAD_NOTIFICATIONS_QUEUED";
    // Replies to watched comments, and hearts and like milestones on the account's, which the renderer finds
    static final String REPLY_FEED_TYPE = "comment-reply";
    static final String HEART_FEED_TYPE = "comment-heart";
    static final String LIKE_FEED_TYPE = "comment-like";
    /** New items of RSS feeds, such as podcast episodes, whose ID is their link */
    static final String FEED_ITEM_FEED_TYPE = "rss";
    // Finished downloads, whose ID is the download's, followed by `/videoId` when the player can play it
    static final String DOWNLOAD_COMPLETED_FEED_TYPE = "download-completed";
    static final String DOWNLOAD_FAILED_FEED_TYPE = "download-failed";
    // Matches the in-app notification history limit.
    private static final int SHOWN_LIMIT = 100;
    private static final long[] THUMBNAIL_RETRY_DELAYS_MILLIS = { 2000, 5000 };
    // Loads notification thumbnails one at a time; the thread ends when idle.
    private static final ThreadPoolExecutor THUMBNAILS = new ThreadPoolExecutor(0, 1, 30, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
    // The notifications whose thumbnail still loads, by their tag and ID. The system keeps listing a canceled one
    // for a moment, so its thumbnail would bring it back.
    private static final Map<String, Notification> AWAITING_THUMBNAILS = new HashMap<>();
    private static final String TAG = "new-upload";
    // Apart from the uploads, as reading all news on another device leaves this device's downloads alone.
    private static final String DOWNLOAD_TAG = "download";
    // Silent notifications share a group whose (absent) summary is the only member allowed to alert.
    private static final String QUIET_GROUP = "quiet-new-uploads";
    private static final int KNOWN_ID_LIMIT = 200;
    private static final int NOTIFIED_ID_LIMIT = 1000;
    // Feeds can surface older entries, for example when a video becomes public.
    private static final long MAXIMUM_AGE_MILLIS = 7L * 86_400_000L;
    private static final int ORIGINAL_TITLE_TIMEOUT_MILLIS = 5_000;
    /** What the state file holds, which only this class writes, or null before it was read */
    private static JSONObject savedState;

    private UploadNotifications() {}

    static synchronized void configure(Context context, JSONObject configuration) {
        preferences(context).edit().putString(CONFIGURATION_KEY, configuration.toString()).apply();
        // Start from a fresh baseline when notifications are enabled again.
        if (!configuration.optBoolean("enabled")) {
            file(context, STATE_FILE).delete();
            savedState = null;
            return;
        }
        try {
            JSONObject state = readState(context);
            if (forgetUnconfiguredFeeds(state, configuration)) writeState(context, state);
        } catch (Exception error) {
            savedState = null;
            android.util.Log.w("OpenTubeXUploads", "Unable to update upload notification state", error);
        }
    }

    /** Drops baselines of feeds whose notifications are off. Mirrors forgetUnconfiguredFeeds. */
    static boolean forgetUnconfiguredFeeds(JSONObject state, JSONObject configuration) {
        JSONObject known = state.optJSONObject("known");
        if (known == null) known = new JSONObject();
        JSONObject channels = configuration.optJSONObject("channels");
        List<String> removed = new ArrayList<>();
        for (Iterator<String> keys = known.keys(); keys.hasNext();) {
            String key = keys.next();
            int separator = key.lastIndexOf(':');
            JSONObject channel = channels == null || separator < 0 ? null : channels.optJSONObject(key.substring(0, separator));
            if (channel == null || !contains(channel.optJSONArray("feedTypes"), key.substring(separator + 1))) removed.add(key);
        }
        for (String key : removed) known.remove(key);
        boolean changed = !removed.isEmpty();
        for (String name : new String[] { "withheld", "upcoming" }) {
            JSONObject byChannel = state.optJSONObject(name);
            if (byChannel == null) continue;
            List<String> forgotten = new ArrayList<>();
            for (Iterator<String> keys = byChannel.keys(); keys.hasNext();) {
                String channelId = keys.next();
                JSONObject channel = channels == null ? null : channels.optJSONObject(channelId);
                JSONArray feedTypes = channel == null ? null : channel.optJSONArray("feedTypes");
                if (feedTypes == null || feedTypes.length() == 0) forgotten.add(channelId);
            }
            for (String channelId : forgotten) byChannel.remove(channelId);
            changed |= !forgotten.isEmpty();
        }
        return changed;
    }

    /** Checks a raw response saved by the scheduled refresh worker. */
    static void observePayload(Context context, String channelId, String feedType, JSONObject payload,
        BooleanSupplier stopped) {
        try {
            // Skip extracting entries from feeds without notifications.
            if (configuredChannel(configuration(context), channelId, feedType) == null) return;
            observe(context, channelId, feedType, entries(feedType, payload, System.currentTimeMillis()), stopped);
        } catch (Exception error) {
            android.util.Log.w("OpenTubeXUploads", "Unable to check for new uploads", error);
        }
    }

    /** @param stopped whether the worker that checks was stopped, which ends the wait for a sync */
    static void observe(Context context, String channelId, String feedType, JSONArray entries,
        BooleanSupplier stopped) throws Exception {
        List<JSONObject> available = new ArrayList<>();
        for (int i = 0; i < entries.length(); i++) {
            JSONObject entry = entries.optJSONObject(i);
            if (entry != null) available.add(entry);
        }

        List<JSONObject> uploads = takeAndSave(context, channelId, feedType, available);
        if (uploads.isEmpty()) return;
        JSONObject blockLists = configuration(context);
        JSONObject channel = configuredChannel(blockLists, channelId, feedType);
        if (channel == null || channel.optBoolean("blocked")) return;
        uploads.removeIf(upload -> isUploadBlocked(blockLists, feedType, upload, null));
        // Another device may have read, removed or watched them since the last sync.
        for (JSONObject upload : uploads) {
            if (!isSuppressed(context, feedType, upload.getString("id"))) {
                SyncBeforeNotifications.await(context, stopped);
                break;
            }
        }

        boolean originalTitles = configuration(context).optBoolean("originalTitles") && !feedType.equals("posts");
        for (JSONObject upload : uploads) {
            String original = originalTitles ? fetchOriginalTitle(upload.getString("id")) : null;
            showUpload(context, channelId, feedType, upload, original != null ? original : upload.optString("title"));
        }
    }

    /** Holds the monitor shared with configure, so notifications turned off during the lookup stay off. */
    private static synchronized void showUpload(Context context, String channelId, String feedType,
        JSONObject upload, String body) throws Exception {
        JSONObject configuration = configuration(context);
        JSONObject channel = configuredChannel(configuration, channelId, feedType);
        // The block lists may have changed during the lookup, or match only the original title.
        if (channel == null || channel.optBoolean("blocked") || isUploadBlocked(configuration, feedType, upload, body)) return;
        JSONObject titles = configuration.optJSONObject("titles");
        String name = channel.optString("name");
        // Ended streams in the live feed are announced like videos.
        String type = upload.optBoolean("live") ? "live" : feedType.equals("live") ? "videos" : feedType;
        String title = (titles == null ? "{channel}" : titles.optString(type, "{channel}"))
            .replace("{channel}", name.isEmpty() ? channelId : name);
        boolean silent = isWithinQuietHours(configuration.optJSONObject("quietHours"), LocalTime.now());
        // With both and in-app only, the app keeps a history and shows notifications itself while visible.
        String mode = configuration.optString("mode", "both");
        boolean history = "both".equals(mode) || "inApp".equals(mode);
        boolean system = !"inApp".equals(mode);
        String thumbnail = thumbnailUrl(configuration, feedType, upload.getString("id"));
        deliver(context, feedType, upload.getString("id"), upload.optBoolean("live"), title, body, thumbnail, history,
            system, silent, false);
    }

    /**
     * Shows that a download completed or failed.
     * @param notifications the mode, titles and thumbnail address, which the app saves with the download configuration
     */
    static void deliverDownload(Context context, JSONObject record, JSONObject notifications) {
        String mode = notifications.optString("mode", "off");
        if (mode.equals("off")) return;
        boolean completed = record.optString("status").equals("completed");
        boolean automatic = record.optBoolean("automatic");
        String videoId = record.optString("videoId");
        String id = String.valueOf(record.optLong("id"));
        // Mirrors getDownloadTarget in src/notificationHistory.js.
        if (completed && Set.of("video", "audio").contains(record.optString("mode")) && videoId.matches("[\\w-]+")) id += "/" + videoId;
        JSONObject payload = record.optJSONObject("retryPayload");
        boolean youtube = videoId.matches("[\\w-]{11}") && (payload == null || !payload.has("externalUrl"));
        String result = completed ? "completed" : "failed";
        deliver(context, completed ? DOWNLOAD_COMPLETED_FEED_TYPE : DOWNLOAD_FAILED_FEED_TYPE, id, false,
            notifications.optString(automatic ? result + "AutomaticTitle" : result + "Title"),
            record.optString("title"),
            youtube ? thumbnailUrl(notifications, "videos", videoId) : null,
            !mode.equals("system"), !mode.equals("inApp"), false, !automatic);
    }

    /**
     * Shows a notification, or leaves it to the visible app. With a history, it
     * is queued until the app adds it to its notification history. Also used for
     * live streams of other platforms, whose `feedType` is `twitch` or `kick` and whose ID is `login/streamId`,
     * and for comment replies and hearts, whose `feedType` is `comment-reply` or
     * `comment-heart` and whose ID is `videoId/commentId`, or `postId/commentId`,
     * and like milestones, whose `feedType` is `comment-like` and whose ID is
     * `videoId/commentId/count`, where `count` is the milestone, such as 10,
     * and new items of RSS feeds, whose `feedType` is `rss` and whose ID is their link,
     * and finished downloads, see deliverDownload.
     * @param hasToast whether the visible app shows a toast for it on its own
     */
    static synchronized void deliver(Context context, String feedType, String id, boolean live, String title,
        String body, String thumbnail, boolean history, boolean system, boolean silent, boolean hasToast) {
        if (isSuppressed(context, feedType, id)) return;
        boolean visible = AppVisibility.isVisible();
        boolean inApp = history && visible;
        if (history) {
            try {
                recordShown(file(context, SHOWN_FILE), new JSONArray().put(new JSONObject()
                    .put("feedType", feedType)
                    .put("id", id)
                    .put("live", live)
                    .put("title", title)
                    .put("body", body)
                    .put("createdAt", System.currentTimeMillis())
                    .put("inApp", inApp && !hasToast)
                    .putOpt("thumbnail", thumbnail)));
            } catch (Exception error) {
                android.util.Log.w("OpenTubeXUploads", "Unable to record a shown upload notification", error);
                // The app has nothing to collect, so the system shows it instead.
                inApp = false;
            }
        }
        if (inApp) {
            // The visible app shows it, also when a background refresh finds it.
            context.sendBroadcast(new Intent(ACTION_QUEUED).setPackage(context.getPackageName()));
            return;
        }
        // In-app only leaves it to the history, which the app collects once visible.
        if (!system || (visible && hasToast)) return;
        try {
            show(context, title, body, feedType, id, live, history, silent, thumbnail);
        } catch (RuntimeException error) {
            // One failed notification must not skip the others.
            android.util.Log.w("OpenTubeXUploads", "Unable to show an upload notification", error);
        }
    }

    /**
     * Replaces what to leave out and removes the matching shown notifications:
     * `dismissed` holds the notifications read or removed in the app's history,
     * also on other devices, as `{ feedType, id }`, and `watched` the IDs of the
     * videos in the watch history. `finished` holds the ones of them that count as
     * watched, for automatic downloads. A null list keeps its last value. With the
     * dismissals, `dismissedThrough` tells until when every notification was
     * read or removed, as when the history was cleared on another device.
     */
    static synchronized void suppress(Context context, JSONArray dismissed, long dismissedThrough, JSONArray watched, JSONArray finished) {
        try {
            JSONObject suppressed = readObject(file(context, SUPPRESSED_FILE));
            if (dismissed != null) suppressed.put("dismissed", dismissed).put("dismissedThrough", dismissedThrough);
            if (watched != null) suppressed.put("watched", watched);
            if (finished != null) suppressed.put("finished", finished);
            writeAtomically(file(context, SUPPRESSED_FILE), suppressed.toString());
            Set<Integer> ids = new HashSet<>();
            JSONArray dismissedNotifications = suppressed.optJSONArray("dismissed");
            for (int i = 0; dismissedNotifications != null && i < dismissedNotifications.length(); i++) {
                JSONObject notification = dismissedNotifications.optJSONObject(i);
                if (notification != null) addNotificationIds(ids, notification.optString("feedType"), notification.optString("id"));
            }
            JSONArray watchedIds = suppressed.optJSONArray("watched");
            for (int i = 0; watchedIds != null && i < watchedIds.length(); i++) addNotificationIds(ids, "videos", watchedIds.optString(i));
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            for (StatusBarNotification notification : manager.getActiveNotifications()) {
                // `when` stays the first delivery's time when a thumbnail is added later.
                if (TAG.equals(notification.getTag()) && (ids.contains(notification.getId()) ||
                    notification.getNotification().when <= suppressed.optLong("dismissedThrough"))) {
                    cancel(manager, TAG, notification.getId());
                }
            }
        } catch (Exception error) {
            android.util.Log.w("OpenTubeXUploads", "Unable to update the suppressed notifications", error);
        }
    }

    /** The videos in the recent watch history of any profile that count as watched. */
    static synchronized Set<String> finishedVideos(Context context) {
        Set<String> videoIds = new HashSet<>();
        try {
            JSONArray finished = readObject(file(context, SUPPRESSED_FILE)).optJSONArray("finished");
            for (int i = 0; finished != null && i < finished.length(); i++) videoIds.add(finished.optString(i));
        } catch (java.io.IOException error) {
            android.util.Log.w("OpenTubeXUploads", "Unable to read the watched videos", error);
        }
        return videoIds;
    }

    private static boolean isSuppressed(Context context, String feedType, String id) {
        try {
            return isSuppressed(readObject(file(context, SUPPRESSED_FILE)), feedType, id);
        } catch (java.io.IOException error) {
            return false;
        }
    }

    /** Whether the user already read, removed or watched what a notification is about. */
    static boolean isSuppressed(JSONObject suppressed, String feedType, String id) {
        JSONArray dismissed = suppressed.optJSONArray("dismissed");
        for (int i = 0; dismissed != null && i < dismissed.length(); i++) {
            JSONObject notification = dismissed.optJSONObject(i);
            if (notification != null && id.equals(notification.optString("id")) &&
                isSameFeed(feedType, notification.optString("feedType"))) return true;
        }
        return VIDEO_FEED_TYPES.contains(feedType) && contains(suppressed.optJSONArray("watched"), id);
    }

    private static boolean isSameFeed(String feedType, String other) {
        return feedType.equals(other) || VIDEO_FEED_TYPES.contains(feedType) && VIDEO_FEED_TYPES.contains(other);
    }

    private static void addNotificationIds(Set<Integer> ids, String feedType, String id) {
        if (feedType.isEmpty() || id.isEmpty()) return;
        if (!VIDEO_FEED_TYPES.contains(feedType)) {
            ids.add(notificationId(feedType, id));
            return;
        }
        // Videos and streams share their link, and so their notification ID.
        ids.add(notificationId("videos", id));
        ids.add(notificationId("shorts", id));
    }

    /** Queues notifications until the app adds them to its notification history. */
    static void recordShown(File file, JSONArray notifications) throws Exception {
        JSONArray queued = readArray(file);
        for (int i = 0; i < notifications.length(); i++) queued.put(notifications.get(i));
        JSONArray kept = new JSONArray();
        for (int i = Math.max(0, queued.length() - SHOWN_LIMIT); i < queued.length(); i++) kept.put(queued.get(i));
        writeAtomically(file, kept.toString());
    }

    /**
     * Returns the notifications shown since the last call, and the ones the user
     * opened or dismissed, oldest first. Taken together, so the app adds every
     * entry before it marks the handled ones read.
     */
    static synchronized JSONObject takeShown(Context context) throws Exception {
        return new JSONObject()
            .put("notifications", takeShown(file(context, SHOWN_FILE)))
            .put("dismissed", takeShown(file(context, DISMISSED_FILE)));
    }

    /**
     * Records that the user opened or dismissed an upload notification, so the
     * app marks its entry read, and tells a running app to collect it.
     */
    static void recordDismissed(Context context, Intent intent) {
        String feedType = intent == null ? null : intent.getStringExtra(EXTRA_FEED_TYPE);
        String id = intent == null ? null : intent.getStringExtra(EXTRA_ID);
        if (feedType == null || id == null) return;
        // Opening the notification again from a restored activity must not record it twice.
        intent.removeExtra(EXTRA_FEED_TYPE);
        try {
            synchronized (UploadNotifications.class) {
                recordShown(file(context, DISMISSED_FILE), new JSONArray().put(new JSONObject()
                    .put("feedType", feedType)
                    .put("id", id)
                    .put("live", intent.getBooleanExtra(EXTRA_LIVE, false))));
            }
            context.sendBroadcast(new Intent(ACTION_QUEUED).setPackage(context.getPackageName()));
        } catch (Exception error) {
            android.util.Log.w("OpenTubeXUploads", "Unable to record a dismissed upload notification", error);
        }
    }

    /** Whether notifications of a feed type are about watched comments. */
    static boolean isCommentFeedType(String feedType) {
        return REPLY_FEED_TYPE.equals(feedType) || HEART_FEED_TYPE.equals(feedType) || LIKE_FEED_TYPE.equals(feedType);
    }

    private static boolean isDownloadFeedType(String feedType) {
        return DOWNLOAD_COMPLETED_FEED_TYPE.equals(feedType) || DOWNLOAD_FAILED_FEED_TYPE.equals(feedType);
    }

    private static String tag(String feedType) {
        return isDownloadFeedType(feedType) ? DOWNLOAD_TAG : TAG;
    }

    /** Removes the notifications of uploads and downloads the user read or removed in the app. */
    static void cancel(Context context, String feedType, String id) {
        cancel(context.getSystemService(NotificationManager.class), tag(feedType), notificationId(feedType, id));
    }

    private static synchronized void cancel(NotificationManager manager, String tag, int id) {
        AWAITING_THUMBNAILS.remove(tag + id);
        manager.cancel(tag, id);
    }

    static JSONArray takeShown(File file) throws Exception {
        JSONArray queued = readArray(file);
        Files.deleteIfExists(file.toPath());
        return queued;
    }

    private static JSONArray readArray(File file) throws java.io.IOException {
        if (!file.exists()) return new JSONArray();
        try {
            return new JSONArray(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
        } catch (org.json.JSONException invalid) {
            return new JSONArray();
        }
    }

    /**
     * Only the state update is synchronized, like configure, so title lookups do not
     * hold up other feeds and a disabled configuration cannot recreate the state.
     */
    private static synchronized List<JSONObject> takeAndSave(Context context, String channelId, String feedType,
        List<JSONObject> available) throws Exception {
        JSONObject channel = configuredChannel(configuration(context), channelId, feedType);
        if (channel == null) return new ArrayList<>();
        JSONObject state = readState(context);
        String before = channelState(state, channelId, feedType);
        try {
            List<JSONObject> uploads = takeVisibleUploads(state, channelId, feedType, available,
                channel.optBoolean("membersOnly"), System.currentTimeMillis());
            // Most feeds are unchanged. Writing the state of all channels for each of them, like
            // reading it again, would grow with the square of the channels.
            if (!uploads.isEmpty() || !before.equals(channelState(state, channelId, feedType))) writeState(context, state);
            return uploads;
        } catch (Exception error) {
            // The next check starts from the last saved state, so it finds these uploads again.
            savedState = null;
            throw error;
        }
    }

    /** What a check of a channel's feed can change without finding uploads */
    private static String channelState(JSONObject state, String channelId, String feedType) {
        JSONObject known = state.optJSONObject("known");
        JSONObject withheld = state.optJSONObject("withheld");
        JSONObject upcoming = state.optJSONObject("upcoming");
        return (known == null ? null : known.optJSONArray(channelId + ":" + feedType)) + "\n" +
            (withheld == null ? null : withheld.optJSONArray(channelId)) + "\n" +
            (upcoming == null ? null : upcoming.optJSONArray(channelId));
    }

    private static JSONObject configuration(Context context) throws Exception {
        String saved = preferences(context).getString(CONFIGURATION_KEY, null);
        return saved == null ? new JSONObject() : new JSONObject(saved);
    }

    private static JSONObject configuredChannel(JSONObject configuration, String channelId, String feedType) {
        if (!configuration.optBoolean("enabled")) return null;
        JSONObject channels = configuration.optJSONObject("channels");
        JSONObject channel = channels == null ? null : channels.optJSONObject(channelId);
        return channel != null && contains(channel.optJSONArray("feedTypes"), feedType) ? channel : null;
    }

    /** Feeds can carry YouTube's auto-translated titles; oEmbed returns the original one. */
    private static String fetchOriginalTitle(String videoId) {
        HttpURLConnection connection = null;
        // Timeouts apply per connect and read, so a body that keeps streaming also has a deadline.
        long deadline = System.nanoTime() + ORIGINAL_TITLE_TIMEOUT_MILLIS * 1_000_000L;
        try {
            String video = "https://www.youtube.com/watch?v=" + Uri.encode(videoId);
            connection = (HttpURLConnection) AndroidProxy.openConnection(new URL("https://www.youtube.com/oembed?url=" + Uri.encode(video)));
            connection.setConnectTimeout(ORIGINAL_TITLE_TIMEOUT_MILLIS);
            connection.setReadTimeout(ORIGINAL_TITLE_TIMEOUT_MILLIS);
            if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) return null;
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            try (InputStream input = connection.getInputStream()) {
                byte[] buffer = new byte[8192];
                for (int count; (count = input.read(buffer)) >= 0;) {
                    if (System.nanoTime() > deadline) return null;
                    output.write(buffer, 0, count);
                }
            }
            String title = new JSONObject(output.toString(StandardCharsets.UTF_8.name())).optString("title");
            return title.isEmpty() ? null : title;
        } catch (Exception error) {
            // Keep the feed title when the video is unavailable or the request fails.
            return null;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    /**
     * Records a channel feed and returns its entries that appeared since the last
     * observation. The first observation of a feed only establishes a baseline,
     * and a response without overlap is treated as a replaced list, not as uploads.
     * Both still return videos that a feed of the channel listed as upcoming.
     * Upcoming entries are skipped until they go live or are published. Their IDs
     * are kept per channel, as newer uploads can be listed above them by then.
     */
    static List<JSONObject> takeNewUploads(JSONObject state, String channelId, String feedType, List<JSONObject> entries, long now) throws Exception {
        String key = channelId + ":" + feedType;
        List<JSONObject> available = new ArrayList<>();
        LinkedHashSet<String> nextUpcoming = new LinkedHashSet<>();
        for (JSONObject entry : entries) {
            if (entry.optString("id").isEmpty()) continue;
            if (entry.optBoolean("upcoming")) nextUpcoming.add(entry.getString("id"));
            else available.add(entry);
        }
        JSONObject knownByFeed = state.optJSONObject("known");
        if (knownByFeed == null) state.put("known", knownByFeed = new JSONObject());
        JSONArray notified = state.optJSONArray("notified");
        if (notified == null) notified = new JSONArray();
        JSONArray known = knownByFeed.optJSONArray(key);
        // Shorts and streams can move between feeds, so IDs another feed of the channel
        // already recorded are not new, even when this feed's baseline is younger.
        Set<String> knownElsewhere = new HashSet<>();
        for (Iterator<String> keys = knownByFeed.keys(); keys.hasNext();) {
            String otherKey = keys.next();
            if (otherKey.equals(key) || !otherKey.startsWith(channelId + ":")) continue;
            JSONArray ids = knownByFeed.optJSONArray(otherKey);
            if (ids != null) for (int i = 0; i < ids.length(); i++) knownElsewhere.add(ids.optString(i));
        }

        Set<String> knownIds = new HashSet<>();
        LinkedHashSet<String> updated = new LinkedHashSet<>();
        for (JSONObject entry : available) updated.add(entry.getString("id"));
        if (known != null) for (int i = 0; i < known.length(); i++) {
            knownIds.add(known.getString(i));
            updated.add(known.getString(i));
        }
        knownByFeed.put(key, limit(updated, KNOWN_ID_LIMIT));

        JSONObject upcomingByChannel = state.optJSONObject("upcoming");
        if (upcomingByChannel == null) state.put("upcoming", upcomingByChannel = new JSONObject());
        JSONArray upcoming = upcomingByChannel.optJSONArray(channelId);
        Set<String> scheduled = new HashSet<>();
        if (upcoming != null) for (int i = 0; i < upcoming.length(); i++) {
            scheduled.add(upcoming.getString(i));
            nextUpcoming.add(upcoming.getString(i));
        }
        for (JSONObject entry : available) nextUpcoming.remove(entry.getString("id"));
        if (nextUpcoming.isEmpty()) upcomingByChannel.remove(channelId);
        else upcomingByChannel.put(channelId, limit(nextUpcoming, KNOWN_ID_LIMIT));

        List<JSONObject> uploads = new ArrayList<>();
        int firstKnownIndex = known != null && known.length() == 0 ? available.size() : -1;
        for (int i = 0; firstKnownIndex < 0 && i < available.size(); i++) {
            if (knownIds.contains(available.get(i).getString("id"))) firstKnownIndex = i;
        }
        // Shorts and streams can also appear in another feed of the same channel.
        Set<String> notifiedIds = new HashSet<>();
        for (int i = 0; i < notified.length(); i++) notifiedIds.add(notified.getString(i));
        LinkedHashSet<String> nextNotified = new LinkedHashSet<>();
        for (int i = 0; i < available.size(); i++) {
            JSONObject entry = available.get(i);
            String id = entry.getString("id");
            if (i >= firstKnownIndex && (!scheduled.contains(id) || knownIds.contains(id))) continue;
            long published = entry.optLong("published");
            if (notifiedIds.contains(id) || knownElsewhere.contains(id) ||
                !(entry.optBoolean("live") || published == 0 || now - published <= MAXIMUM_AGE_MILLIS)) continue;
            uploads.add(entry);
            nextNotified.add(id);
        }
        for (int i = 0; i < notified.length(); i++) nextNotified.add(notified.getString(i));
        state.put("notified", limit(nextNotified, NOTIFIED_ID_LIMIT));
        return uploads;
    }

    /** Mirrors takeVisibleUploads: withholds members-only uploads and notifies them once public. */
    static List<JSONObject> takeVisibleUploads(JSONObject state, String channelId, String feedType, List<JSONObject> entries,
                                               boolean showMembersOnly, long now) throws Exception {
        // Kept per channel because shorts and streams can move between its feeds.
        String key = channelId;
        JSONObject withheldByFeed = state.optJSONObject("withheld");
        if (withheldByFeed == null) state.put("withheld", withheldByFeed = new JSONObject());
        // Once members-only content is shown, withheld uploads are already accessible.
        JSONArray withheld = showMembersOnly ? null : withheldByFeed.optJSONArray(key);
        Set<String> withheldIds = new LinkedHashSet<>();
        if (withheld != null) for (int i = 0; i < withheld.length(); i++) withheldIds.add(withheld.getString(i));
        List<JSONObject> released = new ArrayList<>();
        Set<String> releasedIds = new HashSet<>();
        for (JSONObject entry : entries) {
            String id = entry.optString("id");
            if (!entry.optBoolean("membersOnly") && !entry.optBoolean("upcoming") && withheldIds.contains(id) && releasedIds.add(id)) {
                released.add(entry);
            }
        }
        List<JSONObject> uploads = takeNewUploads(state, channelId, feedType, entries, now);
        LinkedHashSet<String> nextWithheld = new LinkedHashSet<>();
        List<JSONObject> result = new ArrayList<>(released);
        for (JSONObject upload : uploads) {
            if (!showMembersOnly && upload.optBoolean("membersOnly")) nextWithheld.add(upload.getString("id"));
            else if (!releasedIds.contains(upload.getString("id"))) result.add(upload);
        }
        for (String id : withheldIds) if (!releasedIds.contains(id)) nextWithheld.add(id);
        if (nextWithheld.isEmpty()) withheldByFeed.remove(key);
        else withheldByFeed.put(key, limit(nextWithheld, KNOWN_ID_LIMIT));
        return result;
    }

    /** Converts a saved refresh response into the entries produced by normalizeUploadEntries. */
    static JSONArray entries(String feedType, JSONObject payload, long now) throws Exception {
        JSONArray result = new JSONArray();
        if (feedType.equals("posts")) {
            JSONArray comments = payload.optJSONArray("comments");
            if (comments != null) {
                for (int i = 0; i < comments.length(); i++) {
                    JSONObject comment = comments.getJSONObject(i);
                    // Match the foreground parser, which reads contentHtml and publishedText.
                    String text = comment.optString("content");
                    if (text.isEmpty()) text = htmlToText(comment.optString("contentHtml"));
                    long published = comment.optLong("published");
                    if (published <= 0) published = SubscriptionRefreshDownloadMetadata.published(comment.optString("publishedText"), now);
                    result.put(new JSONObject()
                        .put("id", comment.optString("commentId"))
                        .put("title", text)
                        .put("published", published * 1000));
                }
            } else if (payload.optString("backgroundFormat").equals("local")) {
                collectPosts(payload.optJSONObject("data"), result, now);
            }
            return result;
        }
        JSONArray videos = SubscriptionRefreshDownloadMetadata.forDownloads(payload, now).optJSONArray("videos");
        if (videos == null) return result;
        for (int i = 0; i < videos.length(); i++) {
            JSONObject video = videos.getJSONObject(i);
            // Invidious names the uploader instead of listing the channels
            JSONArray channelIds = video.optJSONArray("channelIds");
            if (channelIds == null && video.has("authorId")) channelIds = new JSONArray().put(video.optString("authorId"));
            result.put(new JSONObject()
                .put("id", video.optString("videoId"))
                .put("title", video.optString("title"))
                .put("published", video.optLong("published") * 1000)
                .put("live", video.optBoolean("liveNow"))
                .put("upcoming", video.optBoolean("isUpcoming"))
                .put("membersOnly", video.optBoolean("isMembersOnly"))
                .put("author", video.optString("author"))
                .putOpt("channelIds", channelIds));
        }
        return result;
    }

    private static void collectPosts(Object node, JSONArray posts, long now) throws Exception {
        if (node instanceof JSONArray array) {
            for (int i = 0; i < array.length(); i++) collectPosts(array.get(i), posts, now);
        } else if (node instanceof JSONObject object) {
            // Like the foreground parser, notify about the shared post rather than the original inside it.
            JSONObject shared = object.optJSONObject("sharedPostRenderer");
            JSONObject post = shared != null ? shared : object.optJSONObject("backstagePostRenderer");
            if (post == null) post = object.optJSONObject("postRenderer");
            if (post != null) {
                posts.put(new JSONObject()
                    .put("id", post.optString("postId"))
                    .put("title", SubscriptionRefreshDownloadMetadata.label(post.optJSONObject(shared != null ? "content" : "contentText")))
                    .put("published", SubscriptionRefreshDownloadMetadata.published(
                        SubscriptionRefreshDownloadMetadata.label(post.optJSONObject("publishedTimeText")), now) * 1000));
                return;
            }
            for (Iterator<String> keys = object.keys(); keys.hasNext();) collectPosts(object.get(keys.next()), posts, now);
        }
    }

    /** Mirrors htmlToText in src/newUploadNotifications.js. */
    static String htmlToText(String html) {
        String breaks = html.replaceAll("(?i)<br\\s*/?>", "\n");
        // Scan instead of matching <[^>]*>, which retries every unclosed '<' to the end.
        // One pass removes each '<' through the next '>'; any '<' left has no '>' after it.
        StringBuilder stripped = new StringBuilder(breaks.length());
        for (int index = 0; index < breaks.length();) {
            int open = breaks.indexOf('<', index);
            int close = open < 0 ? -1 : breaks.indexOf('>', open);
            if (close < 0) { stripped.append(breaks, index, breaks.length()); break; }
            stripped.append(breaks, index, open);
            index = close + 1;
        }
        String text = stripped.toString();
        java.util.regex.Matcher matcher = java.util.regex.Pattern
            .compile("(?i)&(?:#(\\d+)|#x([\\da-f]+)|(amp|lt|gt|quot|apos|nbsp));").matcher(text);
        StringBuilder result = new StringBuilder();
        while (matcher.find()) {
            String replacement = matcher.group();
            if (matcher.group(3) != null) {
                switch (matcher.group(3).toLowerCase(java.util.Locale.ROOT)) {
                    case "amp": replacement = "&"; break;
                    case "lt": replacement = "<"; break;
                    case "gt": replacement = ">"; break;
                    case "quot": replacement = "\""; break;
                    case "apos": replacement = "'"; break;
                    default: replacement = "\u00A0";
                }
            } else {
                try {
                    int codePoint = matcher.group(1) != null ? Integer.parseInt(matcher.group(1)) : Integer.parseInt(matcher.group(2), 16);
                    if (Character.isValidCodePoint(codePoint)) replacement = new String(Character.toChars(codePoint));
                } catch (NumberFormatException tooLarge) {
                    // Leave out-of-range references unchanged, like the renderer.
                }
            }
            matcher.appendReplacement(result, java.util.regex.Matcher.quoteReplacement(replacement));
        }
        matcher.appendTail(result);
        return result.toString();
    }

    /** Mirrors isUploadBlocked in src/newUploadNotifications.js. */
    static boolean isUploadBlocked(JSONObject configuration, String feedType, JSONObject upload, String shownTitle) {
        JSONArray hiddenChannels = configuration.optJSONArray("hiddenChannels");
        JSONArray channelIds = upload.optJSONArray("channelIds");
        // Hidden channels are listed by ID or name
        for (int i = 0; hiddenChannels != null && i < hiddenChannels.length(); i++) {
            String hidden = hiddenChannels.optString(i);
            if (hidden.equals(upload.optString("author", null)) || contains(channelIds, hidden)) return true;
        }
        if (feedType.equals("posts")) return false;
        if (contains(configuration.optJSONArray("hiddenVideoIds"), upload.optString("id"))) return true;
        JSONArray forbiddenTitles = configuration.optJSONArray("forbiddenTitles");
        if (forbiddenTitles == null) return false;
        String title = upload.optString("title").toLowerCase(Locale.ROOT);
        String shown = shownTitle == null ? title : shownTitle.toLowerCase(Locale.ROOT);
        String author = upload.optString("author").toLowerCase(Locale.ROOT);
        for (int i = 0; i < forbiddenTitles.length(); i++) {
            String forbidden = forbiddenTitles.optString(i);
            if (title.contains(forbidden) || shown.contains(forbidden) || author.contains(forbidden)) return true;
        }
        return false;
    }

    /** Mirrors isWithinQuietHours in src/newUploadNotifications.js. */
    static boolean isWithinQuietHours(JSONObject quietHours, LocalTime time) {
        if (quietHours == null || !quietHours.has("start") || !quietHours.has("end")) return false;
        int start = quietHours.optInt("start", -1);
        int end = quietHours.optInt("end", -1);
        if (start < 0 || end < 0 || start == end) return false;
        int minute = time.getHour() * 60 + time.getMinute();
        return start < end ? minute >= start && minute < end : minute >= start || minute < end;
    }

    /**
     * Each upload and each broadcast on another platform has its own notification,
     * although the broadcasts of a channel share its address.
     */
    static int notificationId(String feedType, String id) {
        // A download that completes after a retry replaces the news that it failed.
        if (isDownloadFeedType(feedType)) return id.split("/")[0].hashCode();
        // A heart, a reply, and like milestones could lead to the same comment,
        // and an RSS feed item to an upload.
        return (isLiveFeedType(feedType) || feedType.equals(HEART_FEED_TYPE) || feedType.equals(LIKE_FEED_TYPE) ||
            feedType.equals(FEED_ITEM_FEED_TYPE) ? feedType + ":" + id : url(feedType, id)).hashCode();
    }

    /** Whether a feed type announces the live streams of another platform, see liveNotificationTargets.js. */
    private static boolean isLiveFeedType(String feedType) {
        return feedType.equals("twitch") || feedType.equals("kick");
    }

    static String url(String feedType, String id) {
        // RSS feed items lead to their own link
        if (feedType.equals(FEED_ITEM_FEED_TYPE)) return id;
        // Links of the home screen widgets, see getHomeWidgetPage
        if (isDownloadFeedType(feedType)) {
            int separator = id.indexOf('/');
            return separator < 0 ? "opentubex://open/downloads" : "opentubex://open/download/" + id.substring(0, separator);
        }
        // Notifications of other platforms lead to the live stream of the channel
        if (isLiveFeedType(feedType)) {
            return (feedType.equals("kick") ? "https://kick.com/" : "https://www.twitch.tv/") +
                Uri.encode(id.substring(0, Math.max(0, id.indexOf('/'))));
        }
        // Replies and hearts lead to their video or post with the comment highlighted, and their ID is
        // `videoId/commentId`, or `postId/commentId`. Post IDs start with Ug and are longer than the
        // 11 characters of video IDs, like getCommentNotificationTarget tells them apart. Like
        // milestones end with `/count`, the milestone, which the link leaves out.
        if (isCommentFeedType(feedType)) {
            int separator = Math.max(0, id.indexOf('/'));
            String pageId = id.substring(0, separator);
            String comment = id.substring(Math.min(id.length(), separator + 1));
            if (feedType.equals(LIKE_FEED_TYPE) && comment.indexOf('/') != -1) comment = comment.substring(0, comment.indexOf('/'));
            String commentId = Uri.encode(comment);
            return pageId.startsWith("Ug") && pageId.length() >= 22
                ? "https://www.youtube.com/post/" + Uri.encode(pageId) + "?lc=" + commentId
                : "https://www.youtube.com/watch?v=" + Uri.encode(pageId) + "&lc=" + commentId;
        }
        String encoded = Uri.encode(id);
        if (feedType.equals("posts")) return "https://www.youtube.com/post/" + encoded;
        if (feedType.equals("shorts")) return "https://www.youtube.com/shorts/" + encoded;
        return "https://www.youtube.com/watch?v=" + encoded;
    }

    /** @param history whether the app keeps an entry, which opening or dismissing the notification marks read */
    private static void show(Context context, String title, String body, String feedType, String id, boolean live,
        boolean history, boolean silent, String thumbnail) {
        String url = url(feedType, id);
        int notificationId = notificationId(feedType, id);
        OpenTubeXNotificationChannels.createAll(context);
        Notification.Builder builder = new Notification.Builder(context, isCommentFeedType(feedType)
            ? OpenTubeXNotificationChannels.COMMENT_REPLIES_ID
            : isDownloadFeedType(feedType) ? OpenTubeXNotificationChannels.FINISHED_DOWNLOADS_ID
            : OpenTubeXNotificationChannels.NEW_UPLOADS_ID);
        Uri openUri = openUri(feedType, url);
        Intent open = new Intent(Intent.ACTION_VIEW, openUri, context, MainActivity.class);
        if (history) putUpload(open, feedType, id, live);
        PendingIntent contentIntent = PendingIntent.getActivity(
            context,
            notificationId,
            open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        builder
            .setSmallIcon(R.drawable.ic_stat_opentubex)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new Notification.BigTextStyle().bigText(body))
            .setContentIntent(contentIntent)
            .setAutoCancel(true);
        if (history) {
            Intent dismiss = putUpload(new Intent(context, UploadNotificationDismissReceiver.class), feedType, id, live);
            builder.setDeleteIntent(PendingIntent.getBroadcast(
                context,
                notificationId,
                dismiss,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            ));
        }
        addActions(context, builder, feedType, id, live, history);
        if (silent) builder.setGroup(QUIET_GROUP).setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY);
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        String tag = tag(feedType);
        Notification shown = builder.build();
        // A later notification with the same ID replaces this one, such as a completed retry its failure.
        if (thumbnail == null) AWAITING_THUMBNAILS.remove(tag + notificationId);
        else AWAITING_THUMBNAILS.put(tag + notificationId, shown);
        manager.notify(tag, notificationId, shown);
        if (thumbnail == null) return;
        // Show the notification right away and add the thumbnail once it loads.
        THUMBNAILS.execute(() -> {
            Bitmap image = AndroidMediaArtwork.loadBlocking(thumbnail);
            // Proxies and networks can fail a connection now and then; retry, waiting longer the second time.
            for (int attempt = 0; image == null && attempt < THUMBNAIL_RETRY_DELAYS_MILLIS.length; attempt++) {
                try {
                    Thread.sleep(THUMBNAIL_RETRY_DELAYS_MILLIS[attempt]);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    return;
                }
                image = AndroidMediaArtwork.loadBlocking(thumbnail);
            }
            // Shares the monitor of suppress and cancel, so a notification they remove meanwhile stays removed.
            synchronized (UploadNotifications.class) {
                if (!AWAITING_THUMBNAILS.remove(tag + notificationId, shown) || image == null || !isActive(manager, tag, notificationId)) return;
                builder.setLargeIcon(image)
                    .setStyle(new Notification.BigPictureStyle().bigPicture(image).bigLargeIcon((Icon) null).setSummaryText(body))
                    .setOnlyAlertOnce(true);
                try {
                    manager.notify(tag, notificationId, builder.build());
                } catch (RuntimeException error) {
                    android.util.Log.w("OpenTubeXUploads", "Unable to add a thumbnail to an upload notification", error);
                }
            }
        });
    }

    /** Adds the buttons for a video, labeled as the app last told, in the order they show. */
    private static void addActions(Context context, Notification.Builder builder, String feedType, String id, boolean live, boolean history) {
        JSONObject buttons = ShareActions.notificationButtons(context);
        JSONObject labels = buttons.optJSONObject("labels");
        if (labels == null) return;
        for (String action : actions(feedType, live)) {
            String label = labels.optString(action);
            if (label.isEmpty()) continue;
            Intent intent = putUpload(new Intent(action, null, context, UploadNotificationActionReceiver.class), feedType, id, live)
                .putExtra(Intent.EXTRA_TEXT, actionText(feedType, id))
                .putExtra(EXTRA_HISTORY, history)
                .putExtra(EXTRA_SCOPE, buttons.isNull("scope") ? null : buttons.optString("scope"))
                .putExtra(EXTRA_PLAYLIST_ID, buttons.isNull("playlistId") ? null : buttons.optString("playlistId"));
            // The intent's action keeps the buttons of a notification apart.
            PendingIntent pendingIntent = PendingIntent.getBroadcast(
                context,
                notificationId(feedType, id),
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            builder.addAction(new Notification.Action.Builder((Icon) null, label, pendingIntent).build());
        }
    }

    /** What the buttons of a notification do, for videos and RSS feed items. Mirrors getNotificationActions. */
    static List<String> actions(String feedType, boolean live) {
        if (!VIDEO_FEED_TYPES.contains(feedType) && !FEED_ITEM_FEED_TYPE.equals(feedType)) return List.of();
        return live
            ? List.of(ShareActions.PLAYLIST, ShareActions.QUEUE)
            : List.of(ShareActions.PLAYLIST, ShareActions.QUEUE, ShareActions.WATCHED);
    }

    /** The link the actions get, which for RSS feed items tells that it is one, as it can lead anywhere. */
    static String actionText(String feedType, String id) {
        String url = url(feedType, id);
        return FEED_ITEM_FEED_TYPE.equals(feedType) ? openUri(feedType, url).toString() : url;
    }

    /**
     * Queues what the pressed button of a notification does, removes the notification, and marks its entry read.
     * @return whether it was saved
     */
    static boolean queueAction(Context context, Intent intent) {
        if (!ShareActions.addFromNotification(context, intent.getAction(), intent.getStringExtra(Intent.EXTRA_TEXT),
            intent.getStringExtra(EXTRA_SCOPE), intent.getStringExtra(EXTRA_PLAYLIST_ID))) return false;
        cancel(context, intent.getStringExtra(EXTRA_FEED_TYPE), intent.getStringExtra(EXTRA_ID));
        if (intent.getBooleanExtra(EXTRA_HISTORY, false)) recordDismissed(context, intent);
        return true;
    }

    /**
     * MainActivity forwards links to the renderer, including on cold start. The
     * wrapper makes it open them in a new tab, mirrored by getNotificationOpenUrl.
     * RSS feed items open their media page, mirrored by getNotificationOpenFeedItem,
     * as their link can lead anywhere.
     */
    static Uri openUri(String feedType, String url) {
        if (isDownloadFeedType(feedType)) return Uri.parse(url);
        return new Uri.Builder().scheme("opentubex").authority("notification")
            .appendQueryParameter(feedType.equals(FEED_ITEM_FEED_TYPE) ? "feedItem" : "url", url).build();
    }

    private static Intent putUpload(Intent intent, String feedType, String id, boolean live) {
        return intent.putExtra(EXTRA_FEED_TYPE, feedType).putExtra(EXTRA_ID, id).putExtra(EXTRA_LIVE, live);
    }

    /** Whether a notification is still shown, so adding its thumbnail does not bring back a dismissed one. */
    private static boolean isActive(NotificationManager manager, String tag, int id) {
        for (StatusBarNotification notification : manager.getActiveNotifications()) {
            if (notification.getId() == id && tag.equals(notification.getTag())) return true;
        }
        return false;
    }

    static String thumbnailUrl(JSONObject configuration, String feedType, String id) {
        String template = configuration.optString("thumbnailUrl", "");
        if (feedType.equals("posts") || !template.contains("{id}")) return null;
        String url = template.replace("{id}", Uri.encode(id));
        return url.startsWith("https://") || url.startsWith("http://") ? url : null;
    }

    private static boolean contains(JSONArray values, String value) {
        if (values == null) return false;
        for (int i = 0; i < values.length(); i++) if (value.equals(values.optString(i))) return true;
        return false;
    }

    private static JSONArray limit(Set<String> values, int size) {
        JSONArray result = new JSONArray();
        for (String value : values) {
            if (result.length() == size) break;
            result.put(value);
        }
        return result;
    }

    private static JSONObject readState(Context context) throws java.io.IOException {
        if (savedState == null) savedState = readObject(file(context, STATE_FILE));
        return savedState;
    }

    /** Starts fresh for a missing or corrupt file; other read errors propagate so state is not overwritten. */
    private static JSONObject readObject(File file) throws java.io.IOException {
        if (!file.exists()) return new JSONObject();
        try {
            return new JSONObject(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
        } catch (org.json.JSONException invalid) {
            return new JSONObject();
        }
    }

    private static void writeState(Context context, JSONObject state) throws Exception {
        writeAtomically(file(context, STATE_FILE), state.toString());
    }

    private static void writeAtomically(File file, String text) throws Exception {
        File temporary = new File(file.getPath() + ".tmp");
        Files.write(temporary.toPath(), text.getBytes(StandardCharsets.UTF_8));
        Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }

    private static File file(Context context, String name) {
        return new File(context.getFilesDir(), name);
    }

    private static android.content.SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }
}
