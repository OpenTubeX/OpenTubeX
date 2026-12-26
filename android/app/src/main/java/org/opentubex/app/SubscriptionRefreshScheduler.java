package org.opentubex.app;

import android.content.Context;
import android.content.SharedPreferences;

import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;

final class SubscriptionRefreshScheduler {
    private static final long MINIMUM_INTERVAL_MILLIS = TimeUnit.MINUTES.toMillis(15);
    // One job for all feed types. Earlier versions scheduled one for each, with the type at the end.
    static final String WORK_NAME = "subscription-refresh-scheduled";

    private SubscriptionRefreshScheduler() {}

    /** Schedules the next refresh. The worker also calls this for the one after it. */
    static synchronized void reconcile(Context context) {
        List<SubscriptionRefreshConfiguration.Feed> feeds = SubscriptionRefreshConfiguration.readFeeds(context);
        // Keep the schedule until the settings can be read again
        if (feeds == null) return;

        WorkManager workManager = WorkManager.getInstance(context);
        Map<String, Long> intervals = intervals(feeds);
        SubscriptionRefreshDueTimes dueTimes = new SubscriptionRefreshDueTimes(context);
        long now = System.currentTimeMillis();
        long nextRun = Long.MAX_VALUE;
        for (String type : SubscriptionRefreshConfiguration.FEED_TYPES) {
            Long interval = intervals.get(type);
            if (interval == null) dueTimes.forget(type);
            else nextRun = Math.min(nextRun, dueTimes.get(type, interval, now));
        }

        if (!intervals.isEmpty()) {
            PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(
                SubscriptionRefreshWorker.class,
                Collections.min(intervals.values()),
                TimeUnit.MILLISECONDS
            )
                .setNextScheduleTimeOverride(nextRun)
                .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.MINUTES)
                .build();
            // Leaves a refresh that is running alone
            workManager.enqueueUniquePeriodicWork(WORK_NAME, ExistingPeriodicWorkPolicy.UPDATE, request);
        }

        // Cancels the jobs of earlier versions, and this one without a feed to refresh
        Set<String> names = intervals.isEmpty() ? Set.of() : Set.of(WORK_NAME);
        SharedPreferences preferences = context.getSharedPreferences("subscription-refresh", Context.MODE_PRIVATE);
        for (String previous : preferences.getStringSet("schedule-names", Set.of())) {
            if (!names.contains(previous)) workManager.cancelUniqueWork(previous);
        }
        preferences.edit().putStringSet("schedule-names", names).commit();
    }

    /** The feed types to refresh now, with those whose own turn comes soon after. */
    static List<String> dueTypes(Context context, List<SubscriptionRefreshConfiguration.Feed> feeds) {
        SubscriptionRefreshDueTimes dueTimes = new SubscriptionRefreshDueTimes(context);
        Map<String, Long> intervals = intervals(feeds);
        long now = System.currentTimeMillis();
        List<String> types = new ArrayList<>();
        for (Map.Entry<String, Long> entry : intervals.entrySet()) {
            if (dueTimes.isDue(entry.getKey(), entry.getValue(), Collections.min(intervals.values()), now)) types.add(entry.getKey());
        }
        return types;
    }

    /** Leaves the types whose turn has come to the open app, which refreshes by itself. */
    static void skipDueTypes(Context context, List<SubscriptionRefreshConfiguration.Feed> feeds) {
        SubscriptionRefreshDueTimes dueTimes = new SubscriptionRefreshDueTimes(context);
        long now = System.currentTimeMillis();
        intervals(feeds).forEach((type, interval) -> {
            if (dueTimes.get(type, interval, now) <= now) dueTimes.onRefreshed(type, interval, now);
        });
        reconcile(context);
    }

    static void onRefreshed(Context context, List<SubscriptionRefreshConfiguration.Feed> feeds, String type) {
        new SubscriptionRefreshDueTimes(context).onRefreshed(type, intervals(feeds).get(type), System.currentTimeMillis());
    }

    static void onFailed(Context context, String type) {
        new SubscriptionRefreshDueTimes(context).onFailed(type, System.currentTimeMillis());
    }

    private static Map<String, Long> intervals(List<SubscriptionRefreshConfiguration.Feed> feeds) {
        Map<String, Long> intervals = new LinkedHashMap<>();
        for (String type : SubscriptionRefreshConfiguration.FEED_TYPES) {
            List<SubscriptionRefreshConfiguration.Feed> matches = SubscriptionRefreshConfiguration.ofType(feeds, type);
            if (!matches.isEmpty()) intervals.put(type, Math.max(MINIMUM_INTERVAL_MILLIS, matches.get(0).intervalMillis));
        }
        return intervals;
    }
}
