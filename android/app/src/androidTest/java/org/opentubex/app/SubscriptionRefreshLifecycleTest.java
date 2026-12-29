package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.opentubex.app.SubscriptionRefreshTestHelper.await;
import static org.opentubex.app.SubscriptionRefreshTestHelper.beginBatch;
import static org.opentubex.app.SubscriptionRefreshTestHelper.hasRefreshNotification;
import static org.opentubex.app.SubscriptionRefreshTestHelper.plugin;
import static org.opentubex.app.SubscriptionRefreshTestHelper.start;

import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.hardware.display.DisplayManager;
import android.os.Build;
import android.os.Looper;

import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import com.getcapacitor.JSObject;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

@RunWith(AndroidJUnit4.class)
public class SubscriptionRefreshLifecycleTest {
    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();

    @Before
    public void resetCoordinator() {
        DeviceTestHelper.grantNotifications();
        SubscriptionRefreshCoordinator.finish(SubscriptionRefreshCoordinator.snapshot().token());
    }

    @After
    public void refreshDisplayIsReleased() throws Exception {
        await("offscreen refresh display released", () ->
            Arrays.stream(context.getSystemService(DisplayManager.class).getDisplays())
                .noneMatch(display -> display.getName().equals("OpenTubeX subscription refresh")));
    }

    @Test
    public void finishingARefreshSparesTheNextPendingForegroundStart() throws Exception {
        AtomicReference<String> token = new AtomicReference<>();
        AtomicReference<SubscriptionRefreshPlugin> retained = new AtomicReference<>();
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            try {
                scenario.onActivity(activity -> {
                    AppBridge.of(activity).getWebView().loadUrl("about:blank");
                    retained.set(plugin(activity));
                    beginBatch(retained.get());
                    token.set(start(retained.get()).getString("token"));
                });
                assertTrue(SubscriptionRefreshWorker.update(context, token.get(), 12));
                scenario.moveToState(Lifecycle.State.CREATED);
                await("the refresh runs in the foreground", SubscriptionRefreshTestHelper::hasRefreshNotification);
                // A stopped service is destroyed on the main thread. Holding it keeps
                // that instance alive while the next refresh asks for a new start.
                CountDownLatch held = new CountDownLatch(1);
                CountDownLatch release = new CountDownLatch(1);
                new android.os.Handler(Looper.getMainLooper()).post(() -> {
                    held.countDown();
                    try { release.await(); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
                });
                try {
                    assertTrue(held.await(10, TimeUnit.SECONDS));
                    assertTrue(SubscriptionRefreshWorker.finish(context, token.get()));
                    JSObject next = start(retained.get());
                    assertTrue("next start acquires ownership", next.getBool("acquired"));
                    token.set(next.getString("token"));
                    // Android crashes the app when a pending foreground start is stopped
                    // before the service calls startForeground.
                    assertTrue(SubscriptionRefreshWorker.finish(context, token.get()));
                } finally {
                    release.countDown();
                }
                await("the refresh service stops", () -> !hasRefreshNotification() && !refreshServiceRunning(), this::refreshStopDiagnostics);
            } finally {
                if (token.get() != null) SubscriptionRefreshWorker.finish(context, token.get());
                if (retained.get() != null) {
                    await("retained renderer cleaned up", () -> !retained.get().isRendererRetained());
                }
            }
        }
    }

    /**
     * What still ran when the refresh service did not stop. CI has hit that
     * rarely, and its logcat looked the same as in passing runs.
     */
    private String refreshStopDiagnostics() {
        StringBuilder report = new StringBuilder("refresh notification: ").append(hasRefreshNotification())
            .append(", refresh service running: ").append(refreshServiceRunning());
        for (android.service.notification.StatusBarNotification notification
            : context.getSystemService(NotificationManager.class).getActiveNotifications()) {
            report.append("\nnotification ").append(notification.getId()).append(" tag=").append(notification.getTag())
                .append(" foreground service=")
                .append((notification.getNotification().flags & android.app.Notification.FLAG_FOREGROUND_SERVICE) != 0);
        }
        report.append("\nmain thread (").append(Looper.getMainLooper().getThread().getState()).append(')');
        for (StackTraceElement frame : Looper.getMainLooper().getThread().getStackTrace()) report.append("\n    at ").append(frame);
        try {
            report.append('\n').append(FailureDiagnostics.shell("dumpsys activity services " + context.getPackageName()));
        } catch (Exception error) {
            report.append("\nUnable to read the services: ").append(error);
        }
        return report.toString();
    }

    @SuppressWarnings("deprecation")
    private boolean refreshServiceRunning() {
        return context.getSystemService(android.app.ActivityManager.class).getRunningServices(Integer.MAX_VALUE).stream()
            .anyMatch(service -> service.service.getClassName().equals(SubscriptionRefreshService.class.getName()));
    }

    @Test
    public void rejectedBackgroundServiceStartKeepsRefreshUsable() throws Exception {
        assertRejectedServiceStart(true);
    }

    @Test
    public void rejectedServiceStartWhenAppHidesKeepsRefreshUsable() throws Exception {
        assertRejectedServiceStart(false);
    }

    @Test
    public void scheduledNotificationReturnsWhenAppHidesWithoutAnotherProgressUpdate() throws Exception {
        String token = "scheduled-notification-visibility";
        boolean wasVisible = AppVisibility.isVisible();
        Context scheduledContext = new ContextWrapper(context) {
            @Override
            public ComponentName startForegroundService(Intent service) {
                throw new AssertionError("scheduled work must keep its regular notification");
            }
        };
        try {
            assertTrue(SubscriptionRefreshCoordinator.begin(token));
            SubscriptionRefreshCoordinator.update(token, "shorts", 42);
            AppVisibility.setVisible(false);
            publishScheduledNotification(scheduledContext, token, 42);
            await("scheduled notification initially appears", SubscriptionRefreshTestHelper::hasRefreshNotification);

            AppVisibility.setVisible(true);
            SubscriptionRefreshWorker.onAppVisibilityChanged(scheduledContext);
            await("opening the app hides the scheduled notification", () -> !hasRefreshNotification());
            AppVisibility.setVisible(false);
            SubscriptionRefreshWorker.onAppVisibilityChanged(scheduledContext);
            await("hiding the app immediately restores the scheduled notification", SubscriptionRefreshTestHelper::hasRefreshNotification);

            AppVisibility.setVisible(true);
            SubscriptionRefreshWorker.onAppVisibilityChanged(scheduledContext);
            await("reopening hides the restored notification", () -> !hasRefreshNotification());
            publishScheduledNotification(scheduledContext, token, 73);
            assertFalse("progress updates remain silent in the app", hasRefreshNotification());
            assertFalse("scheduled work has no renderer owner", SubscriptionRefreshWorker.isRendererActive(token));
            AppVisibility.setVisible(false);
            SubscriptionRefreshWorker.onAppVisibilityChanged(scheduledContext);
            await("latest progress is restored without another network result", () -> Arrays.stream(
                context.getSystemService(NotificationManager.class).getActiveNotifications())
                .anyMatch(notification -> notification.getId() == SubscriptionRefreshNotification.NOTIFICATION_ID &&
                    "73%".contentEquals(notification.getNotification().extras.getCharSequence(android.app.Notification.EXTRA_TEXT, ""))));
            android.app.Notification notification = Arrays.stream(context.getSystemService(NotificationManager.class).getActiveNotifications())
                .filter(item -> item.getId() == SubscriptionRefreshNotification.NOTIFICATION_ID)
                .findFirst().get().getNotification();
            assertEquals("Refreshing scheduled shorts", notification.extras.getCharSequence(android.app.Notification.EXTRA_TITLE));
            assertEquals("Stop scheduled refresh", notification.actions[0].title);
            notification.actions[0].actionIntent.send();
            await("restored Cancel action reaches the scheduled worker", () -> SubscriptionRefreshCoordinator.isCancelled(token));
            SubscriptionRefreshWorker.onAppVisibilityChanged(scheduledContext);
            await("cancelled work cannot restore its notification", () -> !hasRefreshNotification());
            SubscriptionRefreshWorker.finish(scheduledContext, token);
            SubscriptionRefreshWorker.onAppVisibilityChanged(scheduledContext);
            assertFalse("finished work cannot restore its notification", hasRefreshNotification());
        } finally {
            SubscriptionRefreshWorker.finish(context, token);
            AppVisibility.setVisible(wasVisible);
        }
    }

    private static void publishScheduledNotification(Context context, String token, int progress) throws Exception {
        // Exercise the worker's actual publication path without a network request.
        Method publish = SubscriptionRefreshWorker.class.getDeclaredMethod(
            "publishNotification", Context.class, SubscriptionRefreshState.Snapshot.class);
        publish.setAccessible(true);
        publish.invoke(null, context, new SubscriptionRefreshState.Snapshot(
            token, "Refreshing scheduled shorts", "Stop scheduled refresh", progress));
    }

    private void assertRejectedServiceStart(boolean startsHidden) throws Exception {
        RuntimeException denied = android.os.Build.VERSION.SDK_INT >= 31
            ? new android.app.ForegroundServiceStartNotAllowedException("Background start denied")
            : new IllegalStateException("Background start denied");
        for (RuntimeException rejection : new RuntimeException[] { denied, new SecurityException("Service permission denied") }) {
            boolean wasVisible = AppVisibility.isVisible();
            String token = "rejected-service-start";
            int[] attempts = {0};
            Context rejectingContext = new ContextWrapper(context) {
                @Override
                public ComponentName startForegroundService(Intent service) {
                    assertEquals(SubscriptionRefreshService.class.getName(), service.getComponent().getClassName());
                    attempts[0]++;
                    throw rejection;
                }
            };
            try {
                AppVisibility.setVisible(!startsHidden);
                assertTrue(SubscriptionRefreshWorker.start(rejectingContext, token, "Refreshing subscriptions", "Cancel"));
                if (!startsHidden) {
                    AppVisibility.setVisible(false);
                    SubscriptionRefreshWorker.onAppVisibilityChanged(rejectingContext);
                }
                assertEquals(1, attempts[0]);
                assertTrue("rejection preserves active ownership", SubscriptionRefreshCoordinator.isCurrent(token));
                await("fallback notification appears", SubscriptionRefreshTestHelper::hasRefreshNotification);
                assertTrue(SubscriptionRefreshWorker.update(rejectingContext, token, 42));
                await("fallback notification follows progress", () -> Arrays.stream(
                    context.getSystemService(NotificationManager.class).getActiveNotifications())
                    .anyMatch(notification -> notification.getId() == SubscriptionRefreshNotification.NOTIFICATION_ID &&
                        "42%".contentEquals(notification.getNotification().extras.getCharSequence(android.app.Notification.EXTRA_TEXT, ""))));
                assertTrue(SubscriptionRefreshWorker.cancel(rejectingContext, token));
                assertFalse(SubscriptionRefreshCoordinator.isActive());
                await("cancellation clears fallback notification", () -> !hasRefreshNotification());
            } finally {
                SubscriptionRefreshWorker.finish(context, token);
                AppVisibility.setVisible(wasVisible);
            }
        }
    }

    @Test
    public void destroyingRendererDoesNotFinishAnIndependentRefresh() {
        String token = "independent-scheduled-refresh";
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            try {
                scenario.onActivity(activity -> {
                    AppBridge.of(activity).getWebView().loadUrl("about:blank");
                    assertTrue(SubscriptionRefreshCoordinator.begin(token));
                    assertFalse(start(plugin(activity)).getBool("acquired"));
                });
                scenario.moveToState(Lifecycle.State.DESTROYED);
                assertTrue(SubscriptionRefreshCoordinator.isCurrent(token));
            } finally {
                SubscriptionRefreshCoordinator.finish(token);
            }
        }
    }
}
