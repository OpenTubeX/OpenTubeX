package org.opentubex.app;

import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import android.os.SystemClock;
import android.util.Log;
import android.view.accessibility.AccessibilityNodeInfo;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.runner.Description;
import org.junit.runner.notification.Failure;
import org.junit.runner.notification.RunListener;

/**
 * Logs which window and activity held the screen when a test failed. A test
 * that outlives the runner's per-test timeout, for example in teardown, logs
 * every thread's stack and ends its process so the shard can continue. Before
 * each test, it closes another app's "isn't responding" dialog, which would
 * otherwise keep focus for every later test. It also logs the main and test
 * thread stacks if the main looper stalls for 2 seconds or more, before
 * Android's ANR timeout kills the instrumented process (5 seconds, and 15 on CI,
 * where _scripts/android/prepareEmulator.sh raises it).
 */
public final class FailureDiagnostics extends RunListener {
    private static final String TAG = "FailureDiagnostics";
    private static final long STALL_MINUTES = 12;
    private static final long MAIN_THREAD_STALL_MILLIS = 2000;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ScheduledExecutorService watchdog = Executors.newSingleThreadScheduledExecutor(task -> {
        Thread thread = new Thread(task, "TestWatchdog");
        thread.setDaemon(true);
        return thread;
    });
    private ScheduledFuture<?> stall;
    private ScheduledFuture<?> mainWatch;

    @Override
    public void testStarted(Description description) {
        closeOtherAppsNotRespondingDialog(description);
        stall = watchdog.schedule(() -> reportStall(description), STALL_MINUTES, TimeUnit.MINUTES);
        Thread testThread = Thread.currentThread();
        AtomicLong pendingSince = new AtomicLong();
        AtomicLong lastReportedAt = new AtomicLong();
        Runnable heartbeat = () -> {
            pendingSince.set(0);
            lastReportedAt.set(0);
        };
        mainWatch = watchdog.scheduleWithFixedDelay(() -> {
            long now = SystemClock.uptimeMillis();
            long since = pendingSince.get();
            if (since == 0) {
                pendingSince.set(now);
                mainHandler.post(heartbeat);
                return;
            }
            long blockedMillis = now - since;
            if (blockedMillis >= MAIN_THREAD_STALL_MILLIS &&
                now - lastReportedAt.get() >= MAIN_THREAD_STALL_MILLIS) {
                lastReportedAt.set(now);
                logMainThreadStall(description, blockedMillis, testThread);
            }
        }, 0, 500, TimeUnit.MILLISECONDS);
    }

    @Override
    public void testFinished(Description description) {
        if (stall != null) stall.cancel(false);
        if (mainWatch != null) mainWatch.cancel(false);
    }

    @Override
    public void testFailure(Failure failure) {
        Log.e(TAG, failure.getDescription() + windowState());
    }

    /** On a starved emulator the launcher can stop responding; this app's own dialogs stay open. */
    private static void closeOtherAppsNotRespondingDialog(Description description) {
        try {
            android.app.UiAutomation automation = InstrumentationRegistry.getInstrumentation().getUiAutomation();
            // A freshly connected UiAutomation sees no windows until accessibility reports them.
            AccessibilityNodeInfo root = automation.getRootInActiveWindow();
            for (long deadline = SystemClock.uptimeMillis() + 3000; root == null && SystemClock.uptimeMillis() < deadline;) {
                SystemClock.sleep(100);
                root = automation.getRootInActiveWindow();
            }
            if (root == null || !"android".contentEquals(String.valueOf(root.getPackageName()))) return;
            List<AccessibilityNodeInfo> close = root.findAccessibilityNodeInfosByViewId("android:id/aerr_close");
            if (close.isEmpty()) return;
            List<AccessibilityNodeInfo> titles = root.findAccessibilityNodeInfosByViewId("android:id/alertTitle");
            String title = titles.isEmpty() ? "" : String.valueOf(titles.get(0).getText());
            android.content.Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
            if (title.contains(context.getPackageManager().getApplicationLabel(context.getApplicationInfo()))) return;
            Log.w(TAG, "Closing \"" + title + "\" before " + description);
            close.get(0).performAction(AccessibilityNodeInfo.ACTION_CLICK);
            long deadline = SystemClock.uptimeMillis() + 5000;
            while (SystemClock.uptimeMillis() < deadline) {
                AccessibilityNodeInfo active = automation.getRootInActiveWindow();
                if (active == null || active.findAccessibilityNodeInfosByViewId("android:id/aerr_close").isEmpty()) return;
                SystemClock.sleep(100);
            }
        } catch (RuntimeException error) {
            Log.w(TAG, "Unable to check for another app's dialog", error);
        }
    }

    private static void logMainThreadStall(Description description, long blockedMillis, Thread testThread) {
        Log.w(TAG, description + " main thread unresponsive for " + blockedMillis + "ms");
        logThreadStack(Looper.getMainLooper().getThread());
        if (testThread != null && testThread != Looper.getMainLooper().getThread()) {
            logThreadStack(testThread);
        }
    }

    private static void logThreadStack(Thread thread) {
        StringBuilder stack = new StringBuilder("Thread ").append(thread.getName())
            .append(" (").append(thread.getState()).append(')');
        for (StackTraceElement frame : thread.getStackTrace()) stack.append("\n    at ").append(frame);
        Log.w(TAG, stack.toString());
    }

    private static void reportStall(Description description) {
        // No shell commands here: a wedged device could block them and keep the shard hanging.
        Log.e(TAG, description + " is still running after " + STALL_MINUTES + " minutes");
        for (Map.Entry<Thread, StackTraceElement[]> entry : Thread.getAllStackTraces().entrySet()) {
            StringBuilder stack = new StringBuilder("Thread ").append(entry.getKey().getName())
                .append(" (").append(entry.getKey().getState()).append(')');
            for (StackTraceElement frame : entry.getValue()) stack.append("\n    at ").append(frame);
            Log.e(TAG, stack.toString());
        }
        Process.killProcess(Process.myPid());
    }

    private static String windowState() {
        StringBuilder report = new StringBuilder();
        try {
            for (String line : shell("dumpsys window").split("\n")) {
                if (line.contains("mCurrentFocus") || line.contains("mFocusedApp")) report.append('\n').append(line.trim());
            }
            for (String line : shell("dumpsys activity activities").split("\n")) {
                if (line.contains("ResumedActivity")) report.append('\n').append(line.trim());
            }
            // Keys go to the window that the input dispatcher has in focus, which can lag behind the one above.
            boolean inputFocus = false;
            for (String line : shell("dumpsys input").split("\n")) {
                // The same sections follow once more as they were at the last ANR.
                if (line.contains("at time of last ANR")) break;
                if (line.matches("  Focus\\w+:.*")) inputFocus = line.contains("FocusedWindows") || line.contains("FocusRequests");
                else if (!line.startsWith("    ")) inputFocus = false;
                if (inputFocus) report.append('\n').append(line.trim());
            }
        } catch (Exception error) {
            report.append("\nUnable to read window state: ").append(error);
        }
        return report.toString();
    }

    static String shell(String command) throws Exception {
        ParcelFileDescriptor descriptor = InstrumentationRegistry.getInstrumentation().getUiAutomation().executeShellCommand(command);
        try (InputStream input = new ParcelFileDescriptor.AutoCloseInputStream(descriptor)) {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            for (int count; (count = input.read(buffer)) != -1;) output.write(buffer, 0, count);
            return output.toString("UTF-8");
        }
    }
}
