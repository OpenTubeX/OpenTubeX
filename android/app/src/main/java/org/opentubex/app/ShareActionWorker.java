package org.opentubex.app;

import android.content.Context;
import android.os.Build;
import android.os.SystemClock;

import androidx.annotation.NonNull;
import androidx.work.ExistingWorkPolicy;
import androidx.work.OneTimeWorkRequest;
import androidx.work.OutOfQuotaPolicy;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import java.util.concurrent.TimeUnit;

/**
 * Runs the actions the share menu queued: the app's renderer runs them if it
 * is loaded, otherwise a hidden one does. Android would freeze or end the
 * process while the renderer runs them, as the share menu's activity already
 * finished.
 */
public final class ShareActionWorker extends Worker {
    private static final String WORK = "share-actions";
    // WorkManager stops workers after ten minutes.
    private static final long MAXIMUM_WAIT_MILLIS = TimeUnit.MINUTES.toMillis(9);

    public ShareActionWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    static void enqueue(Context context) {
        OneTimeWorkRequest.Builder request = new OneTimeWorkRequest.Builder(ShareActionWorker.class);
        // Older versions run expedited work as a foreground service with a
        // notification, but they do not freeze cached apps either.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            request.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST);
        }
        // A worker that is already waiting covers the new action as well.
        WorkManager.getInstance(context)
            .enqueueUniqueWork(WORK, ExistingWorkPolicy.APPEND_OR_REPLACE, request.build());
    }

    @NonNull
    @Override
    public Result doWork() {
        Context context = getApplicationContext();
        if (ShareActions.isEmpty(context)) return Result.success();
        long deadline = SystemClock.elapsedRealtime() + MAXIMUM_WAIT_MILLIS;
        try {
            // A renderer that is loaded, also a hidden one, runs them, or reads
            // them once it finished loading.
            if (AndroidSharePlugin.notifyQueued()) {
                while (!ShareActions.awaitEmpty(context, true, remaining(deadline), () -> isStopped() || !AndroidSharePlugin.isListening())) {
                    // The app's renderer removes its listener before it unregisters.
                    while (!isStopped() && !AndroidSharePlugin.isListening() && BackgroundSyncPlugin.hasRenderer() && remaining(deadline) > 0) {
                        Thread.sleep(250);
                    }
                    // A renderer that listens again, such as a reloaded one, runs them.
                    if (isStopped() || !AndroidSharePlugin.isListening() || remaining(deadline) == 0) break;
                }
                // The app's renderer went away before it ran them, such as when
                // the user swiped the app away, so a hidden one takes over.
                if (!isStopped() && !AndroidSharePlugin.isListening() && !BackgroundSyncPlugin.hasRenderer() &&
                    ShareActions.needsHiddenAttempt(context) && ShareActions.beginHiddenAttempt(context)) {
                    BackgroundSyncRenderer.run(context, BackgroundSyncRenderer.REASON_SHARE, remaining(deadline), this::isStopped);
                }
            } else if (BackgroundSyncPlugin.hasRenderer()) {
                // A renderer that is still loading reads them once it loaded.
                ShareActions.awaitEmpty(context, false, MAXIMUM_WAIT_MILLIS, () -> isStopped() || !BackgroundSyncPlugin.hasRenderer());
                // It went away first, so a hidden one takes over.
                if (!isStopped() && !BackgroundSyncPlugin.hasRenderer() && !AndroidSharePlugin.isListening() &&
                    ShareActions.needsHiddenAttempt(context) && ShareActions.beginHiddenAttempt(context)) {
                    BackgroundSyncRenderer.run(context, BackgroundSyncRenderer.REASON_SHARE, remaining(deadline), this::isStopped);
                }
            } else if (ShareActions.beginHiddenAttempt(context)) {
                // Reschedules itself for actions queued while it ran.
                BackgroundSyncRenderer.run(context, BackgroundSyncRenderer.REASON_SHARE, MAXIMUM_WAIT_MILLIS, this::isStopped);
            }
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
        }
        return Result.success();
    }

    private static long remaining(long deadline) {
        return Math.max(0, deadline - SystemClock.elapsedRealtime());
    }
}
