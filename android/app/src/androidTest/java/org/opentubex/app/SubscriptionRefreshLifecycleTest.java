package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.app.NotificationManager;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.ComponentName;
import android.content.Intent;
import android.hardware.display.DisplayManager;
import android.webkit.WebView;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.os.Build;
import android.os.SystemClock;
import android.os.Looper;
import android.os.PowerManager;

import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

import org.junit.Before;
import org.junit.After;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.Arrays;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.lang.reflect.Method;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;

@RunWith(AndroidJUnit4.class)
public class SubscriptionRefreshLifecycleTest {
    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();

    @Before
    public void resetCoordinator() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            InstrumentationRegistry.getInstrumentation().getUiAutomation().grantRuntimePermission(context.getPackageName(),
                android.Manifest.permission.POST_NOTIFICATIONS);
        }
        SubscriptionRefreshCoordinator.resetForTest();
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
                    activity.getBridge().getWebView().loadUrl("about:blank");
                    retained.set(plugin(activity));
                    beginBatch(retained.get());
                    token.set(start(retained.get()).getString("token"));
                });
                assertTrue(SubscriptionRefreshWorker.update(context, token.get(), 12));
                scenario.moveToState(Lifecycle.State.CREATED);
                await("the refresh runs in the foreground", this::hasRefreshNotification);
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
            await("scheduled notification initially appears", this::hasRefreshNotification);

            AppVisibility.setVisible(true);
            SubscriptionRefreshWorker.onAppVisibilityChanged(scheduledContext);
            await("opening the app hides the scheduled notification", () -> !hasRefreshNotification());
            AppVisibility.setVisible(false);
            SubscriptionRefreshWorker.onAppVisibilityChanged(scheduledContext);
            await("hiding the app immediately restores the scheduled notification", this::hasRefreshNotification);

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
            SubscriptionRefreshWorker.completeWorker(scheduledContext, token);
            SubscriptionRefreshWorker.onAppVisibilityChanged(scheduledContext);
            assertFalse("finished work cannot restore its notification", hasRefreshNotification());
        } finally {
            SubscriptionRefreshWorker.completeWorker(context, token);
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
                await("fallback notification appears", this::hasRefreshNotification);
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
    public void removingTaskKeepsRefreshRunningAcrossFeedsAndReopening() throws Exception {
        AtomicReference<String> token = new AtomicReference<>();
        AtomicReference<SubscriptionRefreshPlugin> retained = new AtomicReference<>();
        AtomicReference<WebView> webView = new AtomicReference<>();
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            try {
                scenario.onActivity(activity -> {
                    // Exercise the real plugin and worker without network requests or profile changes.
                    activity.getBridge().getWebView().loadUrl("about:blank");
                    SubscriptionRefreshPlugin plugin = plugin(activity);
                    retained.set(plugin);
                    beginBatch(plugin);
                    webView.set(activity.getBridge().getWebView());
                    JSObject started = start(plugin);
                    assertTrue(started.getBool("acquired"));
                    token.set(started.getString("token"));
                    // A rejected overlapping start must not lose ownership of the first refresh.
                    assertFalse(start(plugin).getBool("acquired"));
                });
                assertFalse("visible refresh has no notification", hasRefreshNotification());
                assertTrue(SubscriptionRefreshWorker.update(context, token.get(), 12));

                scenario.moveToState(Lifecycle.State.CREATED);
                await("background notification appears", this::hasRefreshNotification);
                assertTrue(SubscriptionRefreshCoordinator.isCurrent(token.get()));
                assertTrue(hasRefreshNotification());
                assertTrue(SubscriptionRefreshWorker.update(context, token.get(), 13));

                scenario.moveToState(Lifecycle.State.RESUMED);
                await("returning to app hides notification", () -> !hasRefreshNotification());
                assertTrue("return preserves refresh", SubscriptionRefreshCoordinator.isActive());
                scenario.onActivity(MainActivity::finishAndRemoveTask);
                await("activity destroyed", () -> scenario.getState() == Lifecycle.State.DESTROYED);
                assertTrue("refresh continues after recents dismissal", SubscriptionRefreshCoordinator.isActive());
                await("removed task notification appears", this::hasRefreshNotification);
                assertTrue(SubscriptionRefreshWorker.update(context, token.get(), 14));
                assertEquals("42", javascript(webView.get(), "21 * 2"));

                // Refresh All starts another feed before the detached renderer goes idle.
                finishFeed(retained.get(), token.get());
                Thread.sleep(1500);
                assertTrue("queued feed survives a slow transition", retained.get().isRendererRetained());
                InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                    JSObject next = start(retained.get());
                    assertTrue(next.getBool("acquired"));
                    token.set(next.getString("token"));
                });
                Thread.sleep(1200);
                assertTrue("next feed retains the executor", retained.get().isRendererRetained());
                assertTrue(SubscriptionRefreshWorker.update(context, token.get(), 15));

                // A reopened activity must neither take ownership nor disconnect cleanup.
                try (ActivityScenario<MainActivity> reopened = ActivityScenario.launch(MainActivity.class)) {
                    reopened.onActivity(activity -> {
                        activity.getBridge().getWebView().loadUrl("about:blank");
                        assertFalse(start(plugin(activity)).getBool("acquired"));
                    });
                    assertEquals("43", javascript(webView.get(), "21 * 2 + 1"));
                    finishFeed(retained.get(), token.get());
                    retained.get().endBatch(emptyCall("endBatch", new JSObject()));
                    await("retained renderer released", () -> !retained.get().isRendererRetained());
                    await("refresh notification removed", () -> !hasRefreshNotification());
                    assertFalse(SubscriptionRefreshCoordinator.isActive());
                }
            } finally {
                if (token.get() != null) SubscriptionRefreshWorker.finish(context, token.get());
                if (retained.get() != null) {
                    await("retained renderer cleaned up", () -> !retained.get().isRendererRetained());
                }
            }
        }
    }

    @Test
    public void reopenedActivityReadsAndCancelsRetainedRefreshWithoutNotification() throws Exception {
        AtomicReference<SubscriptionRefreshPlugin> retained = new AtomicReference<>();
        AtomicReference<String> token = new AtomicReference<>();
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            try {
                scenario.onActivity(activity -> {
                    activity.getBridge().getWebView().loadUrl("about:blank");
                    retained.set(plugin(activity));
                    token.set(start(retained.get()).getString("token"));
                    assertTrue(SubscriptionRefreshWorker.update(context, token.get(), 42));
                    activity.finishAndRemoveTask();
                });
                await("activity destroyed", () -> scenario.getState() == Lifecycle.State.DESTROYED);
                await("background notification appears", this::hasRefreshNotification);
                try (ActivityScenario<MainActivity> reopened = ActivityScenario.launch(MainActivity.class)) {
                    reopened.onActivity(activity -> {
                        activity.getBridge().getWebView().loadUrl("about:blank");
                        SubscriptionRefreshPlugin plugin = plugin(activity);
                        AtomicReference<JSObject> state = new AtomicReference<>();
                        plugin.getState(new PluginCall(null, "SubscriptionRefresh", "test", "getState", new JSObject()) {
                            @Override public void resolve(JSObject response) { state.set(response); }
                        });
                        assertTrue(state.get().getBool("inProgress"));
                        assertFalse(state.get().getBool("ownedByRenderer"));
                        assertEquals("videos", state.get().getString("tab"));
                        assertEquals(Integer.valueOf(42), state.get().getInteger("percentage"));
                    });
                    await("reopening hides notification", () -> !hasRefreshNotification());
                    assertTrue("refresh still runs", SubscriptionRefreshCoordinator.isCurrent(token.get()));
                    reopened.onActivity(activity -> plugin(activity).cancel(emptyCall("cancel", new JSObject())));
                    await("cancellation releases old renderer", () -> !retained.get().isRendererRetained());
                    assertFalse(SubscriptionRefreshCoordinator.isActive());
                }
            } finally {
                if (token.get() != null) SubscriptionRefreshWorker.finish(context, token.get());
            }
        }
    }

    @Test
    public void inFlightResponseIsStoredAndRefreshFinishesAfterTaskRemoval() throws Exception {
        assertDelayedRefreshFinishes(RefreshLifecycle.REMOVED);
    }

    @Test
    public void delayedRefreshFinishesWhileOpen() throws Exception {
        assertDelayedRefreshFinishes(RefreshLifecycle.OPEN);
    }

    @Test
    public void delayedRefreshFinishesInBackground() throws Exception {
        assertDelayedRefreshFinishes(RefreshLifecycle.BACKGROUND);
    }

    @Test
    public void delayedRefreshFinishesWithScreenLocked() throws Exception {
        assertDelayedRefreshFinishes(RefreshLifecycle.SCREEN_LOCKED);
    }

    @Test
    public void delayedRefreshFinishesAfterRemovalAndReopening() throws Exception {
        assertDelayedRefreshFinishes(RefreshLifecycle.REOPENED);
    }

    @Test
    public void delayedRefreshFinishesAfterRemovalWithScreenLocked() throws Exception {
        assertDelayedRefreshFinishes(RefreshLifecycle.REMOVED_SCREEN_LOCKED);
    }

    private enum RefreshLifecycle { OPEN, BACKGROUND, SCREEN_LOCKED, REMOVED, REOPENED, REMOVED_SCREEN_LOCKED }

    private void assertDelayedRefreshFinishes(RefreshLifecycle lifecycle) throws Exception {
        CountDownLatch requested = new CountDownLatch(1);
        CountDownLatch response = new CountDownLatch(1);
        CountDownLatch loaded = new CountDownLatch(1);
        AtomicReference<WebView> view = new AtomicReference<>();
        AtomicReference<SubscriptionRefreshPlugin> retained = new AtomicReference<>();
        String token = null;
        ActivityScenario<MainActivity> reopenedDuringRefresh = null;
        boolean restoreScreen = false;
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            try {
                scenario.onActivity(activity -> {
                    retained.set(plugin(activity));
                    view.set(activity.getBridge().getWebView());
                    loadFixture(activity, requested, response, loaded);
                });
                assertTrue("fixture loaded", loaded.await(10, TimeUnit.SECONDS));
                javascript(view.get(), """
                    window.refreshError = null;
                    window.refreshDone = false;
                    (async () => {
                        // Timestamps for a failure's report of a start that never resolves.
                        window.refreshStartCalledAt = performance.now();
                        const refresh = await Capacitor.nativePromise('SubscriptionRefresh', 'start', {
                            title: 'Refreshing subscriptions', cancelLabel: 'Cancel'
                        });
                        window.refreshStartResolvedAt = performance.now();
                        window.refreshAcquired = refresh.acquired;
                        if (!refresh.acquired) throw new Error('Refresh not acquired');
                        window.refreshToken = refresh.token;
                        const result = await fetch('/refresh-lifecycle-response').then(r => r.json());
                        // Stop before the test deadline even if the refresh fails,
                        // so animation cannot keep activity teardown waiting for idle.
                        const rendering = document.body.animate([{ opacity: 1 }, { opacity: 0.5 }], {
                            duration: 32, iterations: 1500, direction: 'alternate'
                        });
                        // Feed batches yield between requests. Do not evaluate JavaScript
                        // from the test while waiting: that can wake a frozen renderer.
                        for (let batch = 0; batch < 40; batch++) {
                            await new Promise(resolve => setTimeout(resolve, 1000));
                            window.completedBatches = batch + 1;
                        }
                        rendering.cancel();
                        await new Promise((resolve, reject) => {
                            const open = indexedDB.open('opentubex-recents-lifecycle-test', 1);
                            open.onupgradeneeded = () => open.result.createObjectStore('results');
                            open.onerror = () => reject(open.error);
                            open.onsuccess = () => {
                                const db = open.result;
                                const tx = db.transaction('results', 'readwrite');
                                tx.objectStore('results').put(result, 'response');
                                tx.oncomplete = () => { db.close(); resolve(); };
                                tx.onerror = () => { db.close(); reject(tx.error); };
                            };
                        });
                        await Capacitor.nativePromise('SubscriptionRefresh', 'update', {
                            token: refresh.token, progress: 100
                        });
                        await Capacitor.nativePromise('SubscriptionRefresh', 'finish', { token: refresh.token });
                        window.refreshDone = true;
                    })().catch(error => { window.refreshError = String(error); });
                    true;
                    """);
                awaitJavascript(view.get(), "typeof window.refreshToken", "\"string\"",
                    () -> refreshStartDiagnostics(view.get(), retained.get()));
                token = new org.json.JSONArray("[" + javascript(view.get(), "window.refreshToken") + "]").getString(0);
                assertTrue("refresh request started", requested.await(10, TimeUnit.SECONDS));
                assertFalse("visible refresh has no notification", hasRefreshNotification());
                switch (lifecycle) {
                    case OPEN -> {}
                    case BACKGROUND -> scenario.moveToState(Lifecycle.State.CREATED);
                    case SCREEN_LOCKED -> {
                        restoreScreen = context.getSystemService(PowerManager.class).isInteractive();
                        setScreenAwake(false);
                    }
                    case REMOVED, REOPENED, REMOVED_SCREEN_LOCKED -> {
                        scenario.onActivity(MainActivity::finishAndRemoveTask);
                        await("activity destroyed", () -> scenario.getState() == Lifecycle.State.DESTROYED);
                        assertTrue(retained.get().isRendererRetained());
                        if (lifecycle == RefreshLifecycle.REMOVED_SCREEN_LOCKED) {
                            restoreScreen = context.getSystemService(PowerManager.class).isInteractive();
                            setScreenAwake(false);
                        }
                        if (lifecycle == RefreshLifecycle.REOPENED) {
                            reopenedDuringRefresh = ActivityScenario.launch(MainActivity.class);
                            reopenedDuringRefresh.onActivity(activity ->
                                activity.getBridge().getWebView().loadUrl("about:blank"));
                        }
                    }
                }
                response.countDown();
                if (lifecycle == RefreshLifecycle.REMOVED) {
                    // Rendering must recover when a busy main looper briefly delays
                    // draining the offscreen display. Do not wake JS by polling it.
                    for (int delay = 0; delay < 4; delay++) {
                        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> SystemClock.sleep(500));
                    }
                }
                long completionDeadline = SystemClock.elapsedRealtime() + 55000;
                while (SubscriptionRefreshCoordinator.isActive() && SystemClock.elapsedRealtime() < completionDeadline) {
                    Thread.sleep(50);
                }
                if (SubscriptionRefreshCoordinator.isActive()) {
                    throw new AssertionError("request and database write finish; batches=" +
                        javascript(view.get(), "JSON.stringify({batches: window.completedBatches, visibility: document.visibilityState, error: window.refreshError})"));
                }
                await("finished renderer released", () -> !retained.get().isRendererRetained());
                await("finished notification removed", () -> !hasRefreshNotification());
                assertFalse(SubscriptionRefreshCoordinator.isActive());

                if (restoreScreen) {
                    setScreenAwake(true);
                    restoreScreen = false;
                }
                if (reopenedDuringRefresh != null) {
                    reopenedDuringRefresh.close();
                    reopenedDuringRefresh = null;
                }
                scenario.close();

                CountDownLatch reopenedLoaded = new CountDownLatch(1);
                try (ActivityScenario<MainActivity> reopened = ActivityScenario.launch(MainActivity.class)) {
                    reopened.onActivity(activity -> {
                        view.set(activity.getBridge().getWebView());
                        loadFixture(activity, requested, response, reopenedLoaded);
                    });
                    assertTrue("reopened fixture loaded", reopenedLoaded.await(10, TimeUnit.SECONDS));
                    javascript(view.get(), """
                        window.storedVideo = null;
                        const open = indexedDB.open('opentubex-recents-lifecycle-test', 1);
                        open.onsuccess = () => {
                            const db = open.result;
                            const tx = db.transaction('results', 'readwrite');
                            const read = tx.objectStore('results').get('response');
                            read.onsuccess = () => { window.storedVideo = read.result.videos[0].videoId; };
                            tx.objectStore('results').delete('response');
                            tx.oncomplete = () => db.close();
                        };
                        true;
                        """);
                    awaitJavascript(view.get(), "window.storedVideo", "\"refresh-fixture\"");
                }
            } finally {
                response.countDown();
                // A start that never reached the page still holds the refresh and
                // its offscreen display, which would also fail the next check.
                if (token == null) token = SubscriptionRefreshCoordinator.snapshot().token();
                try {
                    if (token != null) SubscriptionRefreshWorker.finish(context, token);
                    if (retained.get() != null) {
                        await("retained renderer cleaned up", () -> !retained.get().isRendererRetained());
                    }
                } finally {
                    try {
                        if (reopenedDuringRefresh != null) reopenedDuringRefresh.close();
                    } finally {
                        if (restoreScreen) setScreenAwake(true);
                    }
                }
            }
        }
    }

    private void setScreenAwake(boolean awake) throws Exception {
        InstrumentationRegistry.getInstrumentation().getUiAutomation()
            .executeShellCommand("input keyevent " + (awake ? "KEYCODE_WAKEUP" : "KEYCODE_SLEEP")).close();
        await("screen power state restored", () ->
            context.getSystemService(PowerManager.class).isInteractive() == awake);
    }

    private static void loadFixture(
        MainActivity activity, CountDownLatch requested, CountDownLatch response, CountDownLatch loaded
    ) {
        WebView view = activity.getBridge().getWebView();
        view.setWebViewClient(new OpenTubeXWebViewClient(activity.getBridge()) {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView webView, WebResourceRequest request) {
                String path = request.getUrl().getPath();
                if ("/refresh-lifecycle-test.html".equals(path)) {
                    return resource("text/html", "<!doctype html><html><body>Refresh lifecycle fixture</body></html>");
                }
                if ("/refresh-lifecycle-response".equals(path)) {
                    requested.countDown();
                    try {
                        if (!response.await(15, TimeUnit.SECONDS)) return resource("application/json", "{}");
                    } catch (InterruptedException error) {
                        Thread.currentThread().interrupt();
                    }
                    return resource("application/json", "{\"videos\":[{\"videoId\":\"refresh-fixture\"}]}");
                }
                return super.shouldInterceptRequest(webView, request);
            }

            @Override
            public void onPageFinished(WebView webView, String url) {
                super.onPageFinished(webView, url);
                if (url.endsWith("/refresh-lifecycle-test.html")) loaded.countDown();
            }
        });
        view.loadUrl(activity.getBridge().getLocalUrl() + "/refresh-lifecycle-test.html");
    }

    private static WebResourceResponse resource(String type, String body) {
        return new WebResourceResponse(type, "UTF-8",
            new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)));
    }

    private static void awaitJavascript(WebView view, String script, String expected) throws Exception {
        awaitJavascript(view, script, expected, null);
    }

    /** @param diagnostics adds what it reports to the failure message */
    private static void awaitJavascript(
        WebView view, String script, String expected, Supplier<String> diagnostics
    ) throws Exception {
        long deadline = SystemClock.elapsedRealtime() + 10000;
        String actual;
        do {
            actual = javascript(view, script);
            if (expected.equals(actual)) return;
            Thread.sleep(25);
        } while (SystemClock.elapsedRealtime() < deadline);
        assertEquals(diagnostics == null ? null : diagnostics.get(), expected, actual);
    }

    /**
     * Tells apart why the page never got a refresh token: it lacks the bridge,
     * start rejected or was not acquired, the native refresh began but its
     * result did not reach the page, or another call holds the plugin thread.
     */
    private static String refreshStartDiagnostics(WebView view, SubscriptionRefreshPlugin plugin) {
        StringBuilder report = new StringBuilder("refresh start never resolved");
        try {
            report.append("\npage: ").append(javascript(view, """
                JSON.stringify({
                    url: location.href, capacitor: typeof Capacitor, error: window.refreshError,
                    acquired: window.refreshAcquired, calledAt: window.refreshStartCalledAt,
                    resolvedAt: window.refreshStartResolvedAt, now: performance.now(),
                    visibility: document.visibilityState
                })
                """));
        } catch (Throwable error) {
            report.append("\npage unreadable: ").append(error);
        }
        report.append("\nnative: active=").append(SubscriptionRefreshCoordinator.isActive())
            .append(" snapshot=").append(SubscriptionRefreshCoordinator.snapshot());
        if (plugin != null) {
            CountDownLatch ran = new CountDownLatch(1);
            plugin.getBridge().execute(ran::countDown);
            try {
                report.append("\nplugin thread runs a task within 2 s: ").append(ran.await(2, TimeUnit.SECONDS));
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
            }
        }
        Thread.getAllStackTraces().forEach((thread, stack) -> {
            if (!thread.getName().equals("CapacitorPlugins")) return;
            report.append("\nCapacitorPlugins thread ").append(thread.getState()).append(':');
            for (StackTraceElement frame : Arrays.copyOf(stack, Math.min(stack.length, 25))) {
                report.append("\n  at ").append(frame);
            }
        });
        return report.toString();
    }

    @Test
    public void batchSurvivesDismissalBeforeItsFirstFeedStarts() throws Exception {
        AtomicReference<SubscriptionRefreshPlugin> retained = new AtomicReference<>();
        AtomicReference<String> token = new AtomicReference<>();
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            try {
                scenario.onActivity(activity -> {
                    activity.getBridge().getWebView().loadUrl("about:blank");
                    retained.set(plugin(activity));
                    beginBatch(retained.get());
                    activity.finishAndRemoveTask();
                });
                await("activity destroyed", () -> scenario.getState() == Lifecycle.State.DESTROYED);
                assertTrue("batch owns renderer before first feed", retained.get().isRendererRetained());
                await("batch foreground notification appears", this::hasRefreshNotification);
                JSObject first = start(retained.get());
                assertTrue(first.getBool("acquired"));
                token.set(first.getString("token"));
                finishFeed(retained.get(), token.get());
                retained.get().endBatch(emptyCall("endBatch", new JSObject()));
                await("completed batch releases renderer", () -> !retained.get().isRendererRetained());
            } finally {
                if (retained.get() != null) retained.get().endBatch(emptyCall("endBatch", new JSObject()));
                if (token.get() != null) SubscriptionRefreshWorker.finish(context, token.get());
            }
        }
    }

    @Test
    public void successfulStartCannotRaceWithRendererDisposal() throws Exception {
        AtomicReference<String> token = new AtomicReference<>();
        AtomicReference<SubscriptionRefreshPlugin> retained = new AtomicReference<>();
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            try {
                scenario.onActivity(activity -> {
                    activity.getBridge().getWebView().loadUrl("about:blank");
                    retained.set(plugin(activity));
                    token.set(start(retained.get()).getString("token"));
                });
                assertFalse("visible refresh has no notification", hasRefreshNotification());
                scenario.onActivity(MainActivity::finishAndRemoveTask);
                await("activity destroyed", () -> scenario.getState() == Lifecycle.State.DESTROYED);
                synchronized (retained.get()) {
                    SubscriptionRefreshWorker.finish(context, token.get());
                    // The held monitor keeps this exact disposal gate blocked;
                    // unrelated main-thread monitor contention cannot satisfy it.
                    await("cleanup waits at the plugin disposal gate", () -> {
                        Thread main = Looper.getMainLooper().getThread();
                        return main.getState() == Thread.State.BLOCKED &&
                            Arrays.stream(main.getStackTrace()).anyMatch(frame ->
                                frame.getClassName().equals(SubscriptionRefreshPlugin.class.getName()) &&
                                frame.getMethodName().equals("markRendererForDisposal"));
                    });
                    JSObject next = start(retained.get());
                    assertTrue("next start acquires ownership", next.getBool("acquired"));
                    token.set(next.getString("token"));
                }
                InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {});
                assertTrue("successful start retains its renderer", retained.get().isRendererRetained());
                assertTrue(SubscriptionRefreshCoordinator.isCurrent(token.get()));
            } finally {
                if (token.get() != null) SubscriptionRefreshWorker.finish(context, token.get());
                if (retained.get() != null) {
                    await("retained renderer cleaned up", () -> !retained.get().isRendererRetained());
                }
            }
        }
    }

    @Test
    public void notificationCancellationReleasesDismissedRenderer() throws Exception {
        AtomicReference<String> token = new AtomicReference<>();
        AtomicReference<SubscriptionRefreshPlugin> retained = new AtomicReference<>();
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            try {
                scenario.onActivity(activity -> {
                    activity.getBridge().getWebView().loadUrl("about:blank");
                    retained.set(plugin(activity));
                    beginBatch(retained.get());
                    token.set(start(retained.get()).getString("token"));
                });
                assertFalse("visible refresh has no notification", hasRefreshNotification());
                finishFeed(retained.get(), token.get());
                scenario.onActivity(MainActivity::finishAndRemoveTask);
                await("activity destroyed", () -> scenario.getState() == Lifecycle.State.DESTROYED);
                assertTrue(retained.get().isRendererRetained());
                synchronized (retained.get()) {
                    new SubscriptionRefreshCancelReceiver().onReceive(context,
                        new Intent(SubscriptionRefreshCancelReceiver.ACTION_CANCEL)
                            .putExtra(SubscriptionRefreshCancelReceiver.TOKEN_EXTRA, token.get()));
                    assertFalse("cancelled batch cannot start its next feed", start(retained.get()).getBool("acquired"));
                }
                await("cancel releases retained renderer", () -> !retained.get().isRendererRetained());
                await("cancel removes notification", () -> !hasRefreshNotification());
                assertFalse(SubscriptionRefreshCoordinator.isActive());
            } finally {
                if (token.get() != null) SubscriptionRefreshWorker.finish(context, token.get());
                if (retained.get() != null) {
                    await("retained renderer cleaned up", () -> !retained.get().isRendererRetained());
                }
            }
        }
    }

    @Test
    public void destroyingRendererDoesNotFinishAnIndependentRefresh() {
        String token = "independent-scheduled-refresh";
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            try {
                scenario.onActivity(activity -> {
                    activity.getBridge().getWebView().loadUrl("about:blank");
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

    @Test
    public void queuedStartCannotAcquireWorkAfterRendererDestruction() {
        AtomicReference<SubscriptionRefreshPlugin> plugin = new AtomicReference<>();
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> {
                activity.getBridge().getWebView().loadUrl("about:blank");
                plugin.set(plugin(activity));
            });
            scenario.moveToState(Lifecycle.State.DESTROYED);
            AtomicReference<String> rejection = new AtomicReference<>();
            JSObject data = new JSObject();
            data.put("title", "Refreshing subscription videos");
            plugin.get().start(new PluginCall(null, "SubscriptionRefresh", "test", "start", data) {
                @Override
                public void reject(String message) {
                    rejection.set(message);
                }

                @Override
                public void resolve(JSObject response) {
                    SubscriptionRefreshWorker.finish(context, response.getString("token"));
                }
            });
            assertNotNull("destroyed renderer rejects queued start", rejection.get());
            assertFalse(SubscriptionRefreshCoordinator.isActive());
        }
    }

    private static SubscriptionRefreshPlugin plugin(MainActivity activity) {
        return (SubscriptionRefreshPlugin) activity.getBridge().getPlugin("SubscriptionRefresh").getInstance();
    }

    private static void beginBatch(SubscriptionRefreshPlugin plugin) {
        AtomicReference<JSObject> result = new AtomicReference<>();
        plugin.beginBatch(new PluginCall(null, "SubscriptionRefresh", "test", "beginBatch", new JSObject()) {
            @Override public void resolve(JSObject response) { result.set(response); }
        });
        assertTrue("batch acquired", result.get().getBool("acquired"));
    }

    private static void finishFeed(SubscriptionRefreshPlugin plugin, String token) {
        JSObject data = new JSObject();
        data.put("token", token);
        plugin.finish(emptyCall("finish", data));
    }

    private static PluginCall emptyCall(String method, JSObject data) {
        return new PluginCall(null, "SubscriptionRefresh", "test", method, data) {
            @Override public void resolve() {}
        };
    }

    private static JSObject start(SubscriptionRefreshPlugin plugin) {
        AtomicReference<JSObject> result = new AtomicReference<>();
        JSObject data = new JSObject();
        data.put("title", "Refreshing subscription videos");
        data.put("tab", "videos");
        data.put("cancelLabel", "Cancel refresh");
        plugin.start(new PluginCall(null, "SubscriptionRefresh", "test", "start", data) {
            @Override
            public void resolve(JSObject response) {
                result.set(response);
            }
        });
        assertNotNull(result.get());
        return result.get();
    }

    private static String javascript(WebView view, String script) throws Exception {
        AtomicReference<String> result = new AtomicReference<>();
        CountDownLatch evaluated = new CountDownLatch(1);
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() ->
            view.evaluateJavascript(script, value -> {
                result.set(value);
                evaluated.countDown();
            }));
        assertTrue("dismissed renderer executes JavaScript", evaluated.await(15, TimeUnit.SECONDS));
        return result.get();
    }

    private boolean hasRefreshNotification() {
        return Arrays.stream(context.getSystemService(NotificationManager.class).getActiveNotifications())
            .anyMatch(notification -> notification.getId() == SubscriptionRefreshNotification.NOTIFICATION_ID);
    }

    private static void await(String message, BooleanSupplier condition) throws Exception {
        await(message, condition, null);
    }

    /** @param diagnostics adds what it reports to the failure message */
    private static void await(String message, BooleanSupplier condition, Supplier<String> diagnostics) throws Exception {
        long deadline = SystemClock.elapsedRealtime() + 10000;
        while (!condition.getAsBoolean() && SystemClock.elapsedRealtime() < deadline) {
            Thread.sleep(50);
        }
        if (!condition.getAsBoolean()) {
            fail(diagnostics == null ? message : message + "\n" + diagnostics.get());
        }
    }
}
