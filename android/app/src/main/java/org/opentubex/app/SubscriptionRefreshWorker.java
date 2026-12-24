package org.opentubex.app;

import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.SystemClock;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONObject;

import java.io.File;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.BiConsumer;
import java.util.function.Consumer;

public final class SubscriptionRefreshWorker extends Worker {
    private static final String LOG_TAG = "OpenTubeXFetch";
    // WorkManager stops workers after ten minutes. The rest continues with the next run.
    private static final long MAXIMUM_BATCH_MILLIS = 8 * 60 * 1000;
    private static final int FETCH_CONCURRENCY = 4;
    private static final String SHORTS_PREFERENCES = "subscription-refresh-shorts";
    private static final String CHANNELS_WITHOUT_SHORTS = "channelsWithoutShorts";
    private static final SubscriptionRefreshState STATE = new SubscriptionRefreshState();
    // Scheduled workers have no renderer state, but still need their last
    // progress and notification labels when the app returns to the background.
    private static SubscriptionRefreshState.Snapshot lastNotificationSnapshot;

    static boolean isRendererActive(String token) {
        return STATE.snapshot(token) != null;
    }

    static void observeRendererActive(Consumer<Boolean> listener) {
        STATE.observeActive(listener);
    }

    static void removeRendererActiveListener(Consumer<Boolean> listener) {
        STATE.removeActiveListener(listener);
    }

    /** How the refresh of one feed type ended. An unfinished one continues from its checkpoint. */
    private enum Outcome { REFRESHED, FAILED, UNFINISHED, CANCELLED }

    @FunctionalInterface
    interface ProfileCompletionWriter {
        void write(SubscriptionRefreshConfiguration.Feed profileFeed) throws Exception;
    }

    public SubscriptionRefreshWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    static synchronized boolean start(Context context, String token, String title, String cancelLabel) {
        if (!SubscriptionRefreshCoordinator.begin(token)) return false;
        STATE.begin(token, title, cancelLabel);
        onAppVisibilityChanged(context);
        return true;
    }

    static synchronized SubscriptionRefreshState.Snapshot rendererSnapshot() {
        return STATE.snapshot(SubscriptionRefreshCoordinator.snapshot().token());
    }

    static synchronized void onAppVisibilityChanged(Context context) {
        Intent service = new Intent(context, SubscriptionRefreshService.class);
        if (AppVisibility.isVisible()) {
            SubscriptionRefreshService.stopIfStarted(context);
            context.getSystemService(NotificationManager.class)
                .cancel(SubscriptionRefreshNotification.NOTIFICATION_ID);
        } else if (rendererSnapshot() != null) {
            SubscriptionRefreshState.Snapshot state = rendererSnapshot();
            service.putExtra("token", state.token).putExtra("title", state.title)
                .putExtra("cancelLabel", state.cancelLabel);
            try {
                if (!SubscriptionRefreshService.start(context, service)) {
                    Log.w(LOG_TAG, "Android declined the subscription refresh service");
                    publishNotification(context, state);
                }
            } catch (IllegalStateException | SecurityException error) {
                Log.w(LOG_TAG, "Unable to start subscription refresh service", error);
                publishNotification(context, state);
            }
        } else if (lastNotificationSnapshot != null) {
            publishNotification(context, lastNotificationSnapshot);
        }
    }

    // Keep notification publication and cancellation in one critical section.
    static synchronized boolean startNextFeed(Context context, String token, String title, String cancelLabel) {
        if (SubscriptionRefreshCoordinator.isCancelled(token)) return false;
        SubscriptionRefreshState.Snapshot snapshot = STATE.nextFeed(token, title, cancelLabel);
        if (snapshot == null) return false;
        publishNotification(context, snapshot);
        return true;
    }

    static synchronized boolean update(Context context, String token, int progress) {
        if (!STATE.update(token, progress)) return false;
        SubscriptionRefreshState.Snapshot snapshot = STATE.takeNotificationSnapshot(token);
        SubscriptionRefreshCoordinator.setProgress(token, progress);
        if (snapshot == null) return true;
        publishNotification(context, snapshot);
        return true;
    }

    private static synchronized void publishNotification(Context context, SubscriptionRefreshState.Snapshot snapshot) {
        if (!SubscriptionRefreshCoordinator.isCurrent(snapshot.token) ||
            SubscriptionRefreshCoordinator.isCancelled(snapshot.token)) return;
        SubscriptionRefreshCoordinator.setProgress(snapshot.token, snapshot.progress);
        lastNotificationSnapshot = snapshot;
        if (AppVisibility.isVisible()) return;
        context.getSystemService(NotificationManager.class).notify(
            SubscriptionRefreshNotification.NOTIFICATION_ID,
            SubscriptionRefreshNotification.build(
                context,
                snapshot.token,
                snapshot.title,
                snapshot.cancelLabel,
                snapshot.progress
            )
        );
    }

    static synchronized boolean finish(Context context, String token) {
        boolean finished = STATE.finish(token);
        if (SubscriptionRefreshCoordinator.finish(token)) lastNotificationSnapshot = null;
        if (finished) {
            NotificationManager notifications = context.getSystemService(NotificationManager.class);
            notifications.cancel(SubscriptionRefreshNotification.NOTIFICATION_ID);
            SubscriptionRefreshService.stopIfStarted(context);
        }
        return finished;
    }

    static synchronized boolean cancel(Context context, String token) {
        boolean cancelled = SubscriptionRefreshCoordinator.cancel(token);
        if (STATE.finish(token)) SubscriptionRefreshCoordinator.finish(token);
        if (cancelled) {
            lastNotificationSnapshot = null;
            SubscriptionRefreshService.stopIfStarted(context);
            context.getSystemService(NotificationManager.class)
                .cancel(SubscriptionRefreshNotification.NOTIFICATION_ID);
        }
        return cancelled;
    }

    static synchronized void dismissInactiveNotification(Context context) {
        if (!SubscriptionRefreshCoordinator.isActive()) {
            context.getSystemService(NotificationManager.class)
                .cancel(SubscriptionRefreshNotification.NOTIFICATION_ID);
        }
    }

    static synchronized void completeWorker(Context context, String token) {
        STATE.finish(token);
        if (SubscriptionRefreshCoordinator.finish(token)) {
            lastNotificationSnapshot = null;
            SubscriptionRefreshService.stopIfStarted(context);
            context.getSystemService(NotificationManager.class)
                .cancel(SubscriptionRefreshNotification.NOTIFICATION_ID);
        }
    }

    @NonNull
    @Override
    public Result doWork() {
        return doScheduledWork();
    }

    private Result doScheduledWork() {
        Context context = getApplicationContext();
        // Android freezes the hidden app between jobs, so a server may have closed
        // kept-alive connections unseen. Requests would reuse their relay tunnels
        // and wait for replies that never come, so close the ones idle for a while.
        if (!AppVisibility.isVisible()) AndroidProxy.closeStaleTunnels(AndroidProxyRelay.clock.getAsLong());

        List<SubscriptionRefreshConfiguration.Feed> feeds = SubscriptionRefreshConfiguration.readFeeds(context);
        if (feeds == null) return Result.retry();
        if (AppVisibility.isVisible()) {
            SubscriptionRefreshScheduler.skipDueTypes(context, feeds);
            return Result.success();
        }

        String token = UUID.randomUUID().toString();
        // The app still refreshes on its own
        if (!SubscriptionRefreshCoordinator.begin(token)) return Result.retry();

        try {
            long batchStartedAt = SystemClock.elapsedRealtime();
            boolean cancelled = false;
            for (String feedType : SubscriptionRefreshScheduler.dueTypes(context, feeds)) {
                // The settings can change during a refresh, such as to another API server.
                feeds = SubscriptionRefreshConfiguration.readFeeds(context);
                if (feeds == null) return Result.retry();
                List<SubscriptionRefreshConfiguration.Feed> typeFeeds = SubscriptionRefreshConfiguration.ofType(feeds, feedType);
                if (typeFeeds.isEmpty()) continue;
                // Cancelling the notification skips the types that would have followed, too,
                // also when the user cancels right as one of them finishes.
                cancelled |= SubscriptionRefreshCoordinator.isCancelled(token);
                Outcome outcome = cancelled ? Outcome.CANCELLED : refresh(context, token, typeFeeds, feedType, batchStartedAt);
                if (outcome == Outcome.UNFINISHED) break;
                if (outcome == Outcome.FAILED) SubscriptionRefreshScheduler.onFailed(context, feedType);
                else SubscriptionRefreshScheduler.onRefreshed(context, feeds, feedType);
                cancelled |= outcome == Outcome.CANCELLED;
            }
        } finally {
            completeWorker(context, token);
            SubscriptionRefreshScheduler.reconcile(context);
        }
        return Result.success();
    }

    private Outcome refresh(
        Context context,
        String token,
        List<SubscriptionRefreshConfiguration.Feed> feeds,
        String feedType,
        long batchStartedAt
    ) {
        SubscriptionRefreshConfiguration.Feed feed = feeds.get(0);
        Set<String> channelIds = new LinkedHashSet<>();
        for (SubscriptionRefreshConfiguration.Feed profileFeed : feeds) {
            channelIds.addAll(profileFeed.channelIds);
        }

        SubscriptionRefreshCoordinator.update(token, feedType, 0);
        int completed = 0;
        int failed = 0;
        Set<String> failedProfileIds = new LinkedHashSet<>();
        SubscriptionRefreshNotificationProgress notificationProgress =
            new SubscriptionRefreshNotificationProgress();
        ExecutorService fetches = Executors.newFixedThreadPool(FETCH_CONCURRENCY);
        // Channels whose last Shorts refresh found none, so their Shorts tab is
        // asked before the RSS feed and playlist, which are missing for them
        SharedPreferences shortsPreferences = context.getSharedPreferences(SHORTS_PREFERENCES, Context.MODE_PRIVATE);
        Set<String> channelsWithoutShorts = feedType.equals("shorts")
            ? new HashSet<>(shortsPreferences.getStringSet(CHANNELS_WITHOUT_SHORTS, Collections.emptySet()))
            : null;
        if (channelsWithoutShorts != null) channelsWithoutShorts.retainAll(channelIds);
        try {
            List<String> orderedChannelIds = new ArrayList<>(channelIds);
            int firstPassCount = orderedChannelIds.size();
            SubscriptionRefreshCheckpoint checkpoint = SubscriptionRefreshCheckpoint.load(
                new File(context.getFilesDir(), "subscription-refresh-" + feedType + ".properties"),
                SubscriptionRefreshCheckpoint.configurationId(feeds),
                firstPassCount
            );
            // Channels that failed once are fetched again after the others, so
            // errors that go away on their own, such as HTTP 404 or 500, aren't listed
            List<String> retryChannelIds = new ArrayList<>(checkpoint.retryChannelIds);
            orderedChannelIds.addAll(retryChannelIds);
            Map<String, JSONObject> pendingRetryFailures = new LinkedHashMap<>(checkpoint.pendingRetryFailures);
            completed = checkpoint.completed;
            failed = checkpoint.failed;
            failedProfileIds.addAll(checkpoint.failedProfileIds);
            // A periodic job may recreate the process while the app is closed, where
            // Android does not allow starting WorkManager's foreground service. Keep
            // the durable work owned by JobScheduler and make its progress visible
            // with a regular notification instead.
            publishNotification(context,
                new SubscriptionRefreshState.Snapshot(
                    token,
                    feed.title,
                    feed.cancelLabel,
                    channelIds.isEmpty() ? 100 : (int) Math.round((completed + failed) * 100.0 / channelIds.size())
                )
            );

            int total = channelIds.size();
            // Fetch a few channels ahead, but store them in order, so the checkpoint
            // stays a single index. The foreground refresh fetches in parallel too.
            ArrayDeque<Future<JSONObject>> fetching = new ArrayDeque<>();
            int nextFetch = checkpoint.nextIndex;
            for (int index = checkpoint.nextIndex; index < orderedChannelIds.size(); index++) {
                boolean batchEnded = SystemClock.elapsedRealtime() - batchStartedAt >= MAXIMUM_BATCH_MILLIS;
                // Requests already sent finish this batch; later channels wait for the next one.
                // Retries start once every channel of the first pass has finished.
                while (
                    !batchEnded && nextFetch < orderedChannelIds.size() && fetching.size() < FETCH_CONCURRENCY &&
                    (nextFetch < firstPassCount || index >= firstPassCount)
                ) {
                    String nextChannelId = orderedChannelIds.get(nextFetch++);
                    boolean withoutShorts = channelsWithoutShorts != null && channelsWithoutShorts.contains(nextChannelId);
                    fetching.add(fetches.submit(() -> SubscriptionRefreshHttpClient.fetch(feed, nextChannelId, withoutShorts)));
                }
                if (fetching.isEmpty()) return Outcome.UNFINISHED;
                Future<JSONObject> fetch = fetching.remove();
                String channelId = orderedChannelIds.get(index);
                List<String> profileIds = targetProfileIds(feeds, channelId);
                JSONObject payload = null;
                Exception fetchError = null;
                while (payload == null && fetchError == null) {
                    if (SubscriptionRefreshCoordinator.isCancelled(token)) {
                        recordPendingRetryFailures(context, feeds, feedType, pendingRetryFailures);
                        checkpoint.clear();
                        return Outcome.CANCELLED;
                    }
                    if (isStopped()) return Outcome.UNFINISHED;
                    try {
                        payload = fetch.get(1, TimeUnit.SECONDS);
                    } catch (TimeoutException waiting) {
                        // Check for cancellation again while the request runs.
                    } catch (InterruptedException error) {
                        Thread.currentThread().interrupt();
                        return Outcome.UNFINISHED;
                    } catch (ExecutionException error) {
                        if (error.getCause() instanceof Error fatal) throw fatal;
                        fetchError = error.getCause() instanceof Exception cause ? cause : error;
                    }
                }
                // The retry's own result replaces the first failure
                if (index >= firstPassCount) pendingRetryFailures.remove(channelId);
                try {
                    if (fetchError != null) throw fetchError;
                    if (channelsWithoutShorts != null && (SubscriptionRefreshHttpClient.hasNoEntries(payload)
                        ? channelsWithoutShorts.add(channelId)
                        : channelsWithoutShorts.remove(channelId))) {
                        shortsPreferences.edit().putStringSet(CHANNELS_WITHOUT_SHORTS, new HashSet<>(channelsWithoutShorts)).apply();
                    }
                    // Profiles share the subscribed channel's response.
                    SubscriptionRefreshResultStore.ChannelPayload result =
                        new SubscriptionRefreshResultStore.ChannelPayload(channelId, payload);
                    boolean stored = false;
                    long timestamp = System.currentTimeMillis();
                    for (String profileId : profileIds) {
                        try {
                            SubscriptionRefreshResultStore.writeChannel(
                                context,
                                profileId,
                                feedType,
                                result,
                                timestamp
                            );
                            stored = true;
                        } catch (Exception error) {
                            failedProfileIds.add(profileId);
                            recordFailure(
                                context,
                                Collections.singletonList(profileId),
                                feedType,
                                null,
                                "Android result store",
                                error
                            );
                        }
                    }
                    if (stored) {
                        UploadNotifications.observePayload(context, channelId, feedType, payload, this::isStopped);
                        if (BuildConfig.BUNDLES_YT_DLP) try { YtDlpDownloads.get(context).discover(channelId, feedType, payload); }
                        catch (Exception error) { android.util.Log.w("OpenTubeXYtDlp", "Unable to queue automatic downloads", error); }
                        AutomaticThumbnails.saveLater(context, feed, channelId, payload);
                        completed++;
                    } else {
                        failed++;
                    }
                } catch (Exception error) {
                    if (index < firstPassCount) {
                        retryChannelIds.add(channelId);
                        orderedChannelIds.add(channelId);
                        // Listed if the retry doesn't run because the refresh is cancelled
                        SubscriptionRefreshRequestDiagnostic diagnostic = logFailure(feedType, "Subscription backend", error);
                        pendingRetryFailures.put(channelId, new JSONObject()
                            .put("diagnostic", diagnostic.toJson())
                            .put("unavailable", isUnavailable(error)));
                        checkpoint.save(index + 1, completed, failed, failedProfileIds, retryChannelIds, pendingRetryFailures);
                        continue;
                    }
                    failed++;
                    failedProfileIds.addAll(profileIds);
                    recordFailure(
                        context,
                        profileIds,
                        feedType,
                        channelId,
                        "Subscription backend",
                        error
                    );
                }

                checkpoint.save(index + 1, completed, failed, failedProfileIds, retryChannelIds, pendingRetryFailures);
                int progress = total == 0 ? 100 : (int) Math.round((completed + failed) * 100.0 / total);
                if (notificationProgress.advanceTo(progress)) {
                    publishNotification(context,
                        new SubscriptionRefreshState.Snapshot(
                            token,
                            feed.title,
                            feed.cancelLabel,
                            progress
                        )
                    );
                }
            }

            if (SubscriptionRefreshCoordinator.isCancelled(token)) {
                recordPendingRetryFailures(context, feeds, feedType, pendingRetryFailures);
                checkpoint.clear();
                return Outcome.CANCELLED;
            }
            if (isStopped()) return Outcome.UNFINISHED;
            if (failed > 0 && completed == 0 && !channelIds.isEmpty()) {
                checkpoint.clear();
                return Outcome.FAILED;
            }

            long completionTimestamp = System.currentTimeMillis();
            Set<String> completionFailedProfileIds = new LinkedHashSet<>();
            writeProfileCompletions(
                feeds,
                failedProfileIds,
                profileFeed -> {
                    SubscriptionRefreshResultStore.clearFailure(
                        context,
                        profileFeed.profileId,
                        feedType
                    );
                    SubscriptionRefreshResultStore.writeCompletion(
                        context,
                        profileFeed.profileId,
                        feedType,
                        completionTimestamp
                    );
                },
                (profileFeed, error) -> {
                    completionFailedProfileIds.add(profileFeed.profileId);
                    recordFailure(
                        context,
                        Collections.singletonList(profileFeed.profileId),
                        feedType,
                        null,
                        "Android result store",
                        error
                    );
                }
            );
            if (!completionFailedProfileIds.isEmpty()) return Outcome.FAILED;
            checkpoint.clear();
            return Outcome.REFRESHED;
        } catch (Exception error) {
            List<String> profileIds = new ArrayList<>();
            for (SubscriptionRefreshConfiguration.Feed profileFeed : feeds) {
                profileIds.add(profileFeed.profileId);
            }
            recordFailure(
                context,
                profileIds,
                feedType,
                null,
                "Android background worker",
                error
            );
            return Outcome.FAILED;
        } finally {
            // Abandoned requests fail once their thread is interrupted or times out.
            fetches.shutdownNow();
        }
    }

    static List<String> targetProfileIds(
        List<SubscriptionRefreshConfiguration.Feed> feeds,
        String channelId
    ) {
        List<String> profileIds = new ArrayList<>();
        for (SubscriptionRefreshConfiguration.Feed feed : feeds) {
            if (feed.channelIds.contains(channelId)) profileIds.add(feed.profileId);
        }
        return profileIds;
    }

    static void writeProfileCompletions(
        List<SubscriptionRefreshConfiguration.Feed> feeds,
        Set<String> failedProfileIds,
        ProfileCompletionWriter writer,
        BiConsumer<SubscriptionRefreshConfiguration.Feed, Exception> onFailure
    ) {
        for (SubscriptionRefreshConfiguration.Feed profileFeed : feeds) {
            if (failedProfileIds.contains(profileFeed.profileId)) continue;
            try {
                writer.write(profileFeed);
            } catch (Exception error) {
                onFailure.accept(profileFeed, error);
            }
        }
    }

    /**
     * @param channelId the channel that failed, which the app lists above its
     *     feeds, or null for a failure of the whole feed
     */
    private static void recordFailure(
        Context context,
        List<String> profileIds,
        String feedType,
        String channelId,
        String backend,
        Throwable error
    ) {
        writeFailure(
            context,
            profileIds,
            feedType,
            channelId,
            logFailure(feedType, backend, error),
            isUnavailable(error)
        );
    }

    private static SubscriptionRefreshRequestDiagnostic logFailure(String feedType, String backend, Throwable error) {
        SubscriptionRefreshRequestDiagnostic diagnostic =
            SubscriptionRefreshRequestDiagnostic.create(feedType, backend, error);
        Log.w(LOG_TAG, diagnostic.toString());
        return diagnostic;
    }

    private static boolean isUnavailable(Throwable error) {
        return error instanceof SubscriptionRefreshHttpClient.ChannelUnavailableException;
    }

    /** Lists the channels whose retry a cancellation stopped with their first failure. */
    private static void recordPendingRetryFailures(
        Context context,
        List<SubscriptionRefreshConfiguration.Feed> feeds,
        String feedType,
        Map<String, JSONObject> pendingRetryFailures
    ) {
        for (Map.Entry<String, JSONObject> failure : pendingRetryFailures.entrySet()) {
            try {
                writeFailure(
                    context,
                    targetProfileIds(feeds, failure.getKey()),
                    feedType,
                    failure.getKey(),
                    SubscriptionRefreshRequestDiagnostic.fromJson(failure.getValue().getJSONObject("diagnostic")),
                    failure.getValue().optBoolean("unavailable")
                );
            } catch (org.json.JSONException error) {
                Log.e(LOG_TAG, "Unable to read a subscription request diagnostic");
            }
        }
    }

    private static void writeFailure(
        Context context,
        List<String> profileIds,
        String feedType,
        String channelId,
        SubscriptionRefreshRequestDiagnostic diagnostic,
        boolean unavailable
    ) {
        long timestamp = System.currentTimeMillis();
        for (String profileId : profileIds) {
            try {
                if (channelId == null) {
                    SubscriptionRefreshResultStore.writeFailure(context, profileId, feedType, diagnostic, timestamp);
                } else {
                    SubscriptionRefreshResultStore.writeChannelFailure(
                        context,
                        profileId,
                        feedType,
                        channelId,
                        diagnostic,
                        unavailable,
                        timestamp
                    );
                }
            } catch (Exception storageError) {
                Log.e(
                    LOG_TAG,
                    "Unable to persist a subscription request diagnostic: " +
                        storageError.getClass().getSimpleName()
                );
            }
        }
    }
}
