package org.opentubex.app;

import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;

import com.getcapacitor.JSObject;

/**
 * Notices when the system stopped the app while it played, for the diagnostic
 * report. The app gets no other sign of it: playback just goes on once it runs
 * again. Main thread only.
 */
final class PlaybackSuspension {
    private static final long CHECK_MS = 10_000;
    /** Well above the delays of a busy device. */
    private static final long SUSPENDED_MS = 30_000;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final Runnable CHECK = PlaybackSuspension::check;
    private static boolean isPlaying;
    private static long checkedAtMs;
    private static long checkedUptimeMs;
    private static JSObject last;

    private PlaybackSuspension() {}

    static void setPlaying(boolean playing) {
        if (isPlaying == playing) return;
        // The app can learn of a pause before the check that was due runs.
        if (isPlaying) measure();
        isPlaying = playing;
        MAIN.removeCallbacks(CHECK);
        if (playing) schedule();
    }

    /** The last time that playback was suspended since the app started, or null. */
    static JSObject last() {
        return last;
    }

    private static void check() {
        measure();
        schedule();
    }

    private static void schedule() {
        checkedAtMs = SystemClock.elapsedRealtime();
        checkedUptimeMs = SystemClock.uptimeMillis();
        MAIN.postDelayed(CHECK, CHECK_MS);
    }

    private static void measure() {
        long elapsedMs = SystemClock.elapsedRealtime() - checkedAtMs;
        if (elapsedMs < CHECK_MS + SUSPENDED_MS) return;
        // The uptime stands still while the device sleeps, but not while only the app is frozen.
        long asleepMs = elapsedMs - (SystemClock.uptimeMillis() - checkedUptimeMs);
        last = new JSObject().put("endedAt", System.currentTimeMillis()).put("seconds", elapsedMs / 1000).put("asleepSeconds", asleepMs / 1000);
        Log.w("PlaybackSuspension", "Playback was suspended: " + last);
    }
}
