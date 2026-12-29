package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.opentubex.app.SubscriptionRefreshTestHelper.await;
import static org.opentubex.app.SubscriptionRefreshTestHelper.beginBatch;
import static org.opentubex.app.SubscriptionRefreshTestHelper.emptyCall;
import static org.opentubex.app.SubscriptionRefreshTestHelper.finishFeed;
import static org.opentubex.app.SubscriptionRefreshTestHelper.hasRefreshNotification;
import static org.opentubex.app.SubscriptionRefreshTestHelper.plugin;
import static org.opentubex.app.SubscriptionRefreshTestHelper.start;
import static org.opentubex.app.WebViewTestHelper.evaluate;

import android.content.Context;
import android.content.Intent;
import android.hardware.display.DisplayManager;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;

import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;

/** The activity's page runs the refresh, so it has to outlive the activity. The Compose interface has a core for that. */
@RunWith(AndroidJUnit4.class)
public class RetainedSubscriptionRefreshTest {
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
    public void removingTaskKeepsRefreshRunningAcrossFeedsAndReopening() throws Exception {
        AtomicReference<String> token = new AtomicReference<>();
        AtomicReference<SubscriptionRefreshPlugin> retained = new AtomicReference<>();
        AtomicReference<WebView> webView = new AtomicReference<>();
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            try {
                scenario.onActivity(activity -> {
                    // Exercise the real plugin and worker without network requests or profile changes.
                    AppBridge.of(activity).getWebView().loadUrl("about:blank");
                    SubscriptionRefreshPlugin plugin = plugin(activity);
                    retained.set(plugin);
                    beginBatch(plugin);
                    webView.set(AppBridge.of(activity).getWebView());
                    JSObject started = start(plugin);
                    assertTrue(started.getBool("acquired"));
                    token.set(started.getString("token"));
                    // A rejected overlapping start must not lose ownership of the first refresh.
                    assertFalse(start(plugin).getBool("acquired"));
                });
                assertFalse("visible refresh has no notification", hasRefreshNotification());
                assertTrue(SubscriptionRefreshWorker.update(context, token.get(), 12));

                scenario.moveToState(Lifecycle.State.CREATED);
                await("background notification appears", SubscriptionRefreshTestHelper::hasRefreshNotification);
                assertTrue(SubscriptionRefreshCoordinator.isCurrent(token.get()));
                assertTrue(hasRefreshNotification());
                assertTrue(SubscriptionRefreshWorker.update(context, token.get(), 13));

                scenario.moveToState(Lifecycle.State.RESUMED);
                await("returning to app hides notification", () -> !hasRefreshNotification());
                assertTrue("return preserves refresh", SubscriptionRefreshCoordinator.isActive());
                scenario.onActivity(MainActivity::finishAndRemoveTask);
                await("activity destroyed", () -> scenario.getState() == Lifecycle.State.DESTROYED);
                assertTrue("refresh continues after recents dismissal", SubscriptionRefreshCoordinator.isActive());
                await("removed task notification appears", SubscriptionRefreshTestHelper::hasRefreshNotification);
                assertTrue(SubscriptionRefreshWorker.update(context, token.get(), 14));
                assertEquals("42", evaluate(webView.get(), "21 * 2"));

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
                        AppBridge.of(activity).getWebView().loadUrl("about:blank");
                        assertFalse(start(plugin(activity)).getBool("acquired"));
                    });
                    assertEquals("43", evaluate(webView.get(), "21 * 2 + 1"));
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
                    AppBridge.of(activity).getWebView().loadUrl("about:blank");
                    retained.set(plugin(activity));
                    token.set(start(retained.get()).getString("token"));
                    assertTrue(SubscriptionRefreshWorker.update(context, token.get(), 42));
                    activity.finishAndRemoveTask();
                });
                await("activity destroyed", () -> scenario.getState() == Lifecycle.State.DESTROYED);
                await("background notification appears", SubscriptionRefreshTestHelper::hasRefreshNotification);
                try (ActivityScenario<MainActivity> reopened = ActivityScenario.launch(MainActivity.class)) {
                    reopened.onActivity(activity -> {
                        AppBridge.of(activity).getWebView().loadUrl("about:blank");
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

    private enum RefreshLifecycle { BACKGROUND, SCREEN_LOCKED, REMOVED, REOPENED, REMOVED_SCREEN_LOCKED }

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
                    view.set(AppBridge.of(activity).getWebView());
                    loadFixture(activity, requested, response, loaded);
                });
                assertTrue("fixture loaded", loaded.await(10, TimeUnit.SECONDS));
                evaluate(view.get(), """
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
                token = new org.json.JSONArray("[" + evaluate(view.get(), "window.refreshToken") + "]").getString(0);
                assertTrue("refresh request started", requested.await(10, TimeUnit.SECONDS));
                assertFalse("visible refresh has no notification", hasRefreshNotification());
                switch (lifecycle) {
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
                                AppBridge.of(activity).getWebView().loadUrl("about:blank"));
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
                        evaluate(view.get(), "JSON.stringify({batches: window.completedBatches, visibility: document.visibilityState, error: window.refreshError})"));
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
                        view.set(AppBridge.of(activity).getWebView());
                        loadFixture(activity, requested, response, reopenedLoaded);
                    });
                    assertTrue("reopened fixture loaded", reopenedLoaded.await(10, TimeUnit.SECONDS));
                    evaluate(view.get(), """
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
        WebView view = AppBridge.of(activity).getWebView();
        view.setWebViewClient(new OpenTubeXWebViewClient(AppBridge.of(activity)) {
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
        view.loadUrl(AppBridge.of(activity).getLocalUrl() + "/refresh-lifecycle-test.html");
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
            actual = evaluate(view, script);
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
            report.append("\npage: ").append(evaluate(view, """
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
                    AppBridge.of(activity).getWebView().loadUrl("about:blank");
                    retained.set(plugin(activity));
                    beginBatch(retained.get());
                    activity.finishAndRemoveTask();
                });
                await("activity destroyed", () -> scenario.getState() == Lifecycle.State.DESTROYED);
                assertTrue("batch owns renderer before first feed", retained.get().isRendererRetained());
                await("batch foreground notification appears", SubscriptionRefreshTestHelper::hasRefreshNotification);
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
                    AppBridge.of(activity).getWebView().loadUrl("about:blank");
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
                    AppBridge.of(activity).getWebView().loadUrl("about:blank");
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
    public void queuedStartCannotAcquireWorkAfterRendererDestruction() {
        AtomicReference<SubscriptionRefreshPlugin> plugin = new AtomicReference<>();
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> {
                AppBridge.of(activity).getWebView().loadUrl("about:blank");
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
}
