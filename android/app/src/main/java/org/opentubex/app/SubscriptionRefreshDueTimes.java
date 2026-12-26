package org.opentubex.app;

import android.content.Context;
import android.content.SharedPreferences;

import java.util.concurrent.TimeUnit;

/**
 * When the feed types refresh next while the app is closed. One job refreshes
 * every type that is due, so that several types don't each wake the device.
 */
final class SubscriptionRefreshDueTimes {
    private static final long FIRST_RETRY_MILLIS = TimeUnit.MINUTES.toMillis(15);
    // As WorkManager's longest backoff
    private static final long LONGEST_RETRY_MILLIS = TimeUnit.HOURS.toMillis(5);
    private static final String DUE_KEY = "due-";
    private static final String RETRY_KEY = "retry-delay-";

    private final SharedPreferences preferences;

    SubscriptionRefreshDueTimes(Context context) {
        this(context.getSharedPreferences("subscription-refresh-due", Context.MODE_PRIVATE));
    }

    SubscriptionRefreshDueTimes(SharedPreferences preferences) {
        this.preferences = preferences;
    }

    /** When a type refreshes next. A new type waits for its interval, as the open app refreshes it. */
    long get(String type, long intervalMillis, long now) {
        // No later than the schedule allows, after a shorter interval or a clock that was set back
        long latest = now + Math.max(intervalMillis * 3 / 2, preferences.getLong(RETRY_KEY + type, 0));
        long due = Math.min(preferences.getLong(DUE_KEY + type, now + intervalMillis), latest);
        preferences.edit().putLong(DUE_KEY + type, due).apply();
        return due;
    }

    /** Whether a type joins a refresh that runs now, also when its own turn comes soon after. */
    boolean isDue(String type, long intervalMillis, long shortestIntervalMillis, long now) {
        return get(type, intervalMillis, now) <= now + shortestIntervalMillis / 2;
    }

    /** Keeps the type's rhythm, so that types with the same interval stay due together. */
    void onRefreshed(String type, long intervalMillis, long now) {
        long next = get(type, intervalMillis, now) + intervalMillis;
        if (next <= now + intervalMillis / 2) next = now + intervalMillis;
        preferences.edit().putLong(DUE_KEY + type, next).remove(RETRY_KEY + type).apply();
    }

    /** Tries again sooner than the interval, but waits longer after every failure in a row. */
    void onFailed(String type, long now) {
        long delay = Math.min(Math.max(FIRST_RETRY_MILLIS, preferences.getLong(RETRY_KEY + type, 0) * 2), LONGEST_RETRY_MILLIS);
        preferences.edit().putLong(DUE_KEY + type, now + delay).putLong(RETRY_KEY + type, delay).apply();
    }

    void forget(String type) {
        preferences.edit().remove(DUE_KEY + type).remove(RETRY_KEY + type).apply();
    }
}
