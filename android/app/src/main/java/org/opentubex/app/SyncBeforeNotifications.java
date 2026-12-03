package org.opentubex.app;

import android.content.Context;
import android.os.SystemClock;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;

/**
 * Syncs before the hidden app shows new notifications, so it leaves out what
 * other devices already read, removed or watched. Android runs the periodic
 * sync on its own schedule, often long after a refresh found the news.
 */
final class SyncBeforeNotifications {
    // Long enough for a large library; the notifications show anyway once it passed.
    private static final long TIMEOUT_MILLIS = TimeUnit.MINUTES.toMillis(2);
    // Refreshes of several feeds can find news together and share one sync.
    private static final long REUSE_MILLIS = TimeUnit.MINUTES.toMillis(1);

    private static CountDownLatch running;
    private static long finishedAt;
    private static boolean finished;

    private SyncBeforeNotifications() {}

    /**
     * Returns once the sync ended, failed, took too long, or the worker was
     * stopped. Does nothing while the app is visible, whose live sync keeps it
     * current, or when it does not sync in the background.
     */
    static void await(Context context, BooleanSupplier stopped) {
        if (AppVisibility.isVisible() || !BackgroundSyncWorker.isEnabled(context, "sync")) return;
        CountDownLatch latch;
        boolean owner = false;
        synchronized (SyncBeforeNotifications.class) {
            if (running == null) {
                if (finished && SystemClock.elapsedRealtime() - finishedAt < REUSE_MILLIS) return;
                running = new CountDownLatch(1);
                owner = true;
            }
            latch = running;
        }
        try {
            if (owner) sync(context, stopped);
            else {
                long deadline = SystemClock.elapsedRealtime() + TIMEOUT_MILLIS;
                // Wake up periodically to notice that WorkManager stopped the worker.
                while (!latch.await(1, TimeUnit.SECONDS)) {
                    if (stopped.getAsBoolean() || SystemClock.elapsedRealtime() >= deadline) return;
                }
            }
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
        } finally {
            if (owner) {
                synchronized (SyncBeforeNotifications.class) {
                    running = null;
                    finished = true;
                    finishedAt = SystemClock.elapsedRealtime();
                }
                latch.countDown();
            }
        }
    }

    private static void sync(Context context, BooleanSupplier stopped) throws InterruptedException {
        long deadline = SystemClock.elapsedRealtime() + TIMEOUT_MILLIS;
        boolean reloaded = false;
        while (true) {
            int clears = BackgroundSync.clears();
            String hold = BackgroundSyncPlugin.requestSync(context, true);
            if (hold != null) {
                boolean answered;
                try {
                    answered = BackgroundSync.awaitRelease(hold, clears, deadline - SystemClock.elapsedRealtime(), stopped);
                } finally {
                    // A renderer that reloaded while the request went out never answers it.
                    BackgroundSync.end(context, hold);
                }
                if (answered) return;
                reloaded = true;
            }
            long remaining = deadline - SystemClock.elapsedRealtime();
            if (remaining <= 0 || stopped.getAsBoolean()) return;
            // After the app was closed, or a hidden renderer closed once its other
            // tasks ended, a hidden renderer syncs in its place.
            if (!BackgroundSyncPlugin.hasRenderer()) {
                BackgroundSyncRenderer.run(context, BackgroundSyncRenderer.REASON_NOTIFICATIONS, remaining, stopped);
                return;
            }
            // The app's renderer does not sync in the background.
            if (!reloaded) return;
            // Asks its page again once it reloaded and listens.
            Thread.sleep(Math.min(remaining, 1000));
        }
    }
}
