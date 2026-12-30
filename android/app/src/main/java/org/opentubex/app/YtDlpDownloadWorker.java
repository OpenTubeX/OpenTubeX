package org.opentubex.app;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.work.ForegroundInfo;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.text.NumberFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import org.json.JSONObject;

public final class YtDlpDownloadWorker extends Worker {
    static final int NOTIFICATION_ID = 0x5954444c;
    private static final List<String> RUNNING = List.of("preparing", "downloading", "processing");
    private final YtDlpDownloads downloads;
    private final ExecutorService executor = Executors.newFixedThreadPool(10);
    // What the notification shows, guarded by the downloads' lock
    private final Map<Long, JSONObject> running = new HashMap<>();
    private long followedId = -1;
    private int shownCount;
    private boolean wasShown;

    public YtDlpDownloadWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
        downloads = YtDlpDownloads.get(context);
    }

    @NonNull @Override public Result doWork() {
        // Work queued by a previously installed full build cannot run in lite builds.
        if (!BuildConfig.BUNDLES_YT_DLP) return Result.success();
        OpenTubeXNotificationChannels.createAll(getApplicationContext());
        boolean foreground = AppVisibility.isVisible();
        long started = android.os.SystemClock.elapsedRealtime();
        Consumer<JSONObject> progress = record -> {
            try { showProgress(record); }
            catch (Exception error) { Log.w("OpenTubeXYtDlp", "Unable to update download notification", error); }
        };
        downloads.observe(progress);
        try {
            if (!downloads.hasQueued()) return Result.success();
            // Without a foreground service, the first claim shows the notification
            if (foreground) {
                // It needs a notification, so also show the progress of downloads that the user dismissed before
                synchronized (downloads) { downloads.dismissed.clear(); }
                setForegroundAsync(foreground()).get();
            }
            while (!isStopped()) {
                // Closed-app work stays under JobScheduler's execution limit and resumes partial files.
                if (!foreground && android.os.SystemClock.elapsedRealtime() - started > 5 * 60 * 1000) return Result.retry();
                for (long id : downloads.claim()) executor.submit(() -> downloads.run(id));
                synchronized (downloads) {
                    if (!downloads.hasRunning() && !downloads.hasQueued()) return Result.success();
                    downloads.wait(1000);
                }
            }
            return Result.retry();
        } catch (Exception error) {
            return Result.retry();
        } finally {
            downloads.unobserve(progress);
            executor.shutdownNow();
            downloads.stopRunning();
            try { executor.awaitTermination(10, java.util.concurrent.TimeUnit.SECONDS); }
            catch (InterruptedException error) { Thread.currentThread().interrupt(); }
            // Downloads publish with this lock held, so none can bring the notification back afterwards
            synchronized (downloads) { getApplicationContext().getSystemService(NotificationManager.class).cancel(NOTIFICATION_ID); }
        }
    }

    @Override public void onStopped() {
        executor.shutdownNow();
        downloads.stopRunning();
    }

    /** Keeps the dismissed notification away until a download that is added later runs. */
    static void dismissNotification(Context context) {
        YtDlpDownloads downloads = YtDlpDownloads.get(context);
        synchronized (downloads) {
            // Android tells about it with a delay, in which showProgress can have noticed, or a later download brought it back
            if (downloads.dismissed.isEmpty() && !isNotificationShown(context)) downloads.dismissed.addAll(downloads.activeIds());
        }
    }

    private static boolean isNotificationShown(Context context) {
        return Arrays.stream(context.getSystemService(NotificationManager.class).getActiveNotifications())
            .anyMatch(notification -> notification.getId() == NOTIFICATION_ID);
    }

    /**
     * Follows one download until it ends, as alternating between parallel ones would be unreadable.
     * Those the user started come first, since only they can become a Live Update.
     */
    private void showProgress(JSONObject record) {
        long id = record.optLong("id");
        // Otherwise an update between the swipe and dismissNotification would bring the notification back
        boolean isShown = isNotificationShown(getApplicationContext());
        if (wasShown && !isShown) {
            downloads.dismissed.addAll(downloads.activeIds());
            // Possibly added just now
            if (record.optString("status").equals("queued")) downloads.dismissed.remove(id);
        }
        wasShown = isShown;
        if (RUNNING.contains(record.optString("status"))) running.put(id, record);
        else running.remove(id);
        // Without a running download, the notification stays until the next one starts or the worker ends
        if (downloads.dismissed.containsAll(running.keySet())) return;
        downloads.dismissed.clear();
        JSONObject followed = Collections.min(running.values(), Comparator.comparing((JSONObject item) -> item.optBoolean("automatic"))
            .thenComparing(item -> item.optLong("id") != followedId).thenComparingLong(item -> item.optLong("queuePosition")));
        // Android drops updates of apps that send too many of them
        if (followed != record && followed.optLong("id") == followedId && running.size() == shownCount) return;
        followedId = followed.optLong("id");
        shownCount = running.size();
        getApplicationContext().getSystemService(NotificationManager.class).notify(NOTIFICATION_ID, notification(followed, shownCount));
    }

    private Notification notification(JSONObject record, int count) {
        Context context = getApplicationContext();
        Context localized = AppLocale.localize(context);
        PendingIntent open = PendingIntent.getActivity(context, 0,
            new Intent(context, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Intent cancel = new Intent(context, YtDlpCancelReceiver.class);
        Intent dismiss = new Intent(context, YtDlpCancelReceiver.class).setAction(YtDlpCancelReceiver.ACTION_DISMISS);
        int accent = ThemeAccent.get(context);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, OpenTubeXNotificationChannels.DOWNLOADS_ID)
            .setSmallIcon(R.drawable.ic_stat_opentubex).setColor(accent)
            .setContentTitle("yt-dlp").setContentIntent(open).setDeleteIntent(broadcast(context, dismiss))
            .addAction(0, localized.getString(android.R.string.cancel), broadcast(context, cancel))
            .setCategory(NotificationCompat.CATEGORY_PROGRESS).setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
            // Otherwise Android holds back the notification of a foreground service for ten seconds
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE);
        // Android 16 and later draw the bar in the system's color unless its segment has one
        NotificationCompat.ProgressStyle progress = new NotificationCompat.ProgressStyle().setProgressIndeterminate(true)
            .addProgressSegment(new NotificationCompat.ProgressStyle.Segment(100).setColor(accent));
        if (record == null) return builder.setStyle(progress).build();

        String status = record.optString("status");
        boolean downloading = status.equals("downloading");
        boolean live = record.optBoolean("live");
        int percent = Math.max(0, Math.min(100, record.optInt("percent")));
        List<String> details = new ArrayList<>();
        if (record.optInt("playlistCount") > 1) details.add(record.optInt("playlistIndex") + "/" + record.optInt("playlistCount"));
        if (live && downloading) {
            // How long a live stream lasts is unknown, so show how much of it is recorded
            Object recorded = YtDlpDownloads.formatDownloadEta(record.optDouble("recordedSeconds", 0));
            details.add(recorded.toString());
            builder.setShortCriticalText(recorded.toString());
        } else if (!live && (downloading || percent > 0 && YtDlpDownloads.TWITCH_CHAT_STEP.equals(record.optString("step")))) {
            String text = NumberFormat.getPercentInstance(localized.getResources().getConfiguration().getLocales().get(0)).format(percent / 100.0);
            details.add(text);
            if (!record.isNull("speed")) details.add(record.optString("speed"));
            if (!record.isNull("eta")) details.add(record.optString("eta"));
            builder.setShortCriticalText(text);
            progress.setProgressIndeterminate(false).setProgress(percent);
        } else if (record.has("output")) {
            // Without progress to show, yt-dlp's latest line shows that the download is still working
            details.add(record.optString("output"));
        }
        if (count > 1) builder.setSubText(localized.getResources().getQuantityString(R.plurals.more_downloads, count - 1, count - 1));
        return builder.setContentTitle(record.optString("title", "yt-dlp")).setContentText(String.join(" • ", details)).setStyle(progress)
            // Live Updates are meant for what the user started. Elsewhere this stays a regular notification.
            .setRequestPromotedOngoing(!record.optBoolean("automatic")).build();
    }

    private static PendingIntent broadcast(Context context, Intent intent) {
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private ForegroundInfo foreground() {
        Notification notification = notification(null, 0);
        return Build.VERSION.SDK_INT >= 29
            ? new ForegroundInfo(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            : new ForegroundInfo(NOTIFICATION_ID, notification);
    }
}
