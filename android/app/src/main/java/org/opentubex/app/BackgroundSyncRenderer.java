package org.opentubex.app;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;

import com.getcapacitor.Bridge;
import com.getcapacitor.Plugin;
import com.getcapacitor.ServerPath;

import java.net.CookieHandler;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;

/**
 * Loads the renderer out of view so the periodic job can sync after the app
 * was closed, and the share menu can save videos without opening it. The page
 * runs its tasks once and reports back, and the app's own renderer replaces it
 * when the app opens.
 */
final class BackgroundSyncRenderer {
    /** Loaded by the periodic job, to run the background tasks such as the sync. */
    static final String REASON_PERIODIC = "periodic";
    /** Loaded to run only the actions the share menu queued. */
    static final String REASON_SHARE = "share";
    /** Loaded to sync only, before new notifications show. */
    static final String REASON_NOTIFICATIONS = "notifications";
    private static final String LOG_TAG = "OpenTubeXSync";
    /** The folder that Capacitor loads by itself. */
    private static final String DEFAULT_ASSETS = "public";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    // Only what its tasks need. Other plugins hold the app's own state, such as
    // its media session, notifications or widgets.
    private static final List<Class<? extends Plugin>> PLUGINS = plugins();

    // Accessed on the main thread only.
    private static Bridge bridge;
    private static Run current;

    private BackgroundSyncRenderer() {}

    private static List<Class<? extends Plugin>> plugins() {
        List<Class<? extends Plugin>> plugins = new ArrayList<>(List.of(
            AndroidProxyPlugin.class,
            AndroidLocalNetworkPlugin.class,
            SecretStoragePlugin.class,
            AndroidStoragePlugin.class,
            LibraryDatabasePlugin.class,
            BackgroundSyncPlugin.class,
            AndroidHttpPlugin.class,
            // The share menu's queue, and its downloads.
            AndroidSharePlugin.class
        ));
        if (BuildConfig.BUNDLES_YT_DLP) plugins.add(YtDlpPlugin.class);
        return List.copyOf(plugins);
    }

    private static final class Run {
        final CountDownLatch done = new CountDownLatch(1);
        final Context context;
        final String reason;
        volatile boolean synced;
        // Another hidden renderer was running, whose end this one waits for.
        volatile Run busyWith;

        Run(Context context, String reason) {
            this.context = context.getApplicationContext();
            this.reason = reason;
        }
    }

    /**
     * Syncs in a hidden renderer, returning once the sync ended, the time ran
     * out, or the worker was stopped. Runs on the worker's thread.
     * @return whether the renderer reported the end of its sync, and for a sync
     *     before notifications, that it synced
     */
    static boolean sync(Context context, long timeoutMillis, BooleanSupplier stopped) throws InterruptedException {
        return run(context, REASON_PERIODIC, timeoutMillis, stopped);
    }

    /**
     * Runs the tasks of the reason in a hidden renderer, like {@link #sync}.
     * While another hidden renderer runs, this waits for its end, which serves
     * a run for the same reason. Otherwise it runs again afterwards: a renderer
     * loaded for another reason did not run its tasks, a periodic one may have
     * synced long before its other tasks ended, and the share menu's may have
     * read the queue before the user shared.
     */
    static boolean run(Context context, String reason, long timeoutMillis, BooleanSupplier stopped) throws InterruptedException {
        long deadline = SystemClock.elapsedRealtime() + timeoutMillis;
        while (true) {
            Run run = new Run(context, reason);
            MAIN.post(() -> start(run));
            try {
                // Wake up periodically to notice that WorkManager stopped the worker.
                while (!run.done.await(1, TimeUnit.SECONDS)) {
                    if (stopped.getAsBoolean() || SystemClock.elapsedRealtime() >= deadline) return run.synced;
                }
            } finally {
                MAIN.post(() -> stop(run));
            }
            Run other = run.busyWith;
            if (other == null) return run.synced;
            while (!other.done.await(1, TimeUnit.SECONDS)) {
                if (stopped.getAsBoolean() || SystemClock.elapsedRealtime() >= deadline) return false;
            }
            if (reason.equals(other.reason) && !REASON_SHARE.equals(reason)) return other.synced;
        }
    }

    private static void start(Run run) {
        // The app's renderer runs its tasks by itself, and a second one would
        // write the same databases.
        if (bridge != null || BackgroundSyncPlugin.hasRenderer()) {
            if (bridge != null) run.busyWith = current;
            run.done.countDown();
            return;
        }
        // The periodic renderer runs the share menu's actions as well, which
        // counts as an attempt, so the share worker's limit holds for it too.
        if (REASON_PERIODIC.equals(run.reason)) ShareActions.beginHiddenAttempt(run.context);
        try {
            Bridge.Builder builder = new Bridge.Builder(new BackgroundSyncHost(run.context, run.reason)).setPlugins(PLUGINS);
            // The Compose interface has a page of its own for the shared code.
            if (!DEFAULT_ASSETS.equals(BuildConfig.WEB_ASSETS)) {
                builder.setServerPath(new ServerPath(ServerPath.PathType.ASSET_PATH, BuildConfig.WEB_ASSETS));
            }
            bridge = builder.create();
            current = run;
        } catch (RuntimeException error) {
            Log.e(LOG_TAG, "Unable to load the renderer for background sync", error);
            bridge = null;
            run.done.countDown();
            // Tries again while the share menu's actions have attempts left.
            if (ShareActions.needsHiddenAttempt(run.context)) ShareActionWorker.enqueue(run.context);
            return;
        }
        // As in MainActivity: keep native requests stateless, and keep plugins
        // away from frames when the top-frame-only bridge is unavailable.
        CookieHandler.setDefault(null);
        bridge.getWebView().removeJavascriptInterface("androidBridge");
    }

    /** Called by the hidden renderer's plugin once its sync ended. */
    /** @param succeeded false when it was loaded to sync before notifications and did not */
    static void finish(Bridge from, boolean succeeded) {
        MAIN.post(() -> {
            if (from != bridge || current == null) return;
            current.synced = succeeded;
            current.done.countDown();
        });
    }

    /** Whether a hidden renderer is loaded. Main thread only. */
    static boolean isLoaded() {
        return bridge != null;
    }

    /** Whether the bridge belongs to the hidden renderer rather than to the app. */
    static boolean isHidden(Bridge candidate) {
        return candidate.getActivity() instanceof BackgroundSyncHost;
    }

    /**
     * Ends the hidden renderer, for example because the app is opening. Its sync
     * stops like it does when Android ends the app, and resumes in the app.
     */
    static void stop() {
        stop(current);
    }

    private static void stop(Run owner) {
        if (bridge == null || owner != current) return;
        Bridge ended = bridge;
        Run run = current;
        bridge = null;
        current = null;
        // Plugins release their holds, cancel their requests, and close the
        // databases after the writes already queued.
        ended.onDestroy();
        ended.onDetachedFromWindow();
        run.done.countDown();
        // The share menu queued actions after this renderer read the queue.
        // Not when the app is opening, whose renderer runs them.
        if (!BackgroundSyncPlugin.hasRenderer() && ShareActions.needsHiddenAttempt(run.context)) {
            ShareActionWorker.enqueue(run.context);
        }
    }
}
