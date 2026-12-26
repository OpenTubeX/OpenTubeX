package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.Manifest;
import android.os.Build;
import android.os.SystemClock;
import android.util.Base64;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.webkit.WebView;

import androidx.test.core.app.ActivityScenario;
import androidx.test.platform.app.InstrumentationRegistry;

import java.io.InputStream;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;

/** Runs JavaScript in the app's WebView and waits for its page. */
final class WebViewTestHelper {
    private static final long TIMEOUT_MS = 15000;

    private WebViewTestHelper() {}

    static WebView webView(ActivityScenario<MainActivity> scenario) {
        AtomicReference<WebView> view = new AtomicReference<>();
        scenario.onActivity(activity -> view.set(activity.getBridge().getWebView()));
        return view.get();
    }

    static String evaluate(ActivityScenario<MainActivity> scenario, String script) throws Exception {
        return evaluate(webView(scenario), script);
    }

    static String evaluate(WebView view, String script) throws Exception {
        return evaluate(view, script, TIMEOUT_MS);
    }

    private static String evaluate(WebView view, String script, long timeoutMs) throws Exception {
        CountDownLatch evaluated = new CountDownLatch(1);
        AtomicReference<String> result = new AtomicReference<>();
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> view.evaluateJavascript(script, value -> {
            result.set(value);
            evaluated.countDown();
        }));
        assertTrue("JavaScript responds", evaluated.await(timeoutMs, TimeUnit.MILLISECONDS));
        return result.get();
    }

    static void await(WebView view, String condition) throws Exception {
        await(view, condition, TIMEOUT_MS);
    }

    static void await(WebView view, String condition, long timeoutMs) throws Exception {
        await(view, condition, timeoutMs, null);
    }

    /** @param diagnosticsScript what a failure reports about the page, or null */
    static void await(WebView view, String condition, long timeoutMs, String diagnosticsScript) throws Exception {
        awaitValue(() -> view, condition, "true", timeoutMs, diagnosticsScript);
    }

    /** @param view read again for each attempt, for tests whose activity is recreated meanwhile */
    static void awaitValue(Supplier<WebView> view, String script, String expected, long timeoutMs, String diagnosticsScript) throws Exception {
        long deadline = SystemClock.uptimeMillis() + timeoutMs;
        String actual;
        do {
            // A starved software-GPU emulator can hold the UI thread, which
            // delivers the reply, for longer than one evaluation's budget.
            actual = evaluate(view.get(), script, Math.max(TIMEOUT_MS, deadline - SystemClock.uptimeMillis()));
            if (expected.equals(actual)) return;
            Thread.sleep(100);
        } while (SystemClock.uptimeMillis() < deadline);
        assertEquals(script + (diagnosticsScript == null ? "" : "; page: " + evaluate(view.get(), diagnosticsScript)), expected, actual);
    }

    /**
     * Takes the app offline, except for its own files. The app requests APIs through a native plugin,
     * so both that and fetch are blocked. Also defines testWatch() in the page, which returns the Watch page.
     */
    static void goOffline(WebView view) throws Exception {
        evaluate(view, """
            (() => {
                const { fetch } = window;
                window.fetch = (url, options) => String(url).startsWith('https://localhost/')
                    ? fetch(url, options) : Promise.reject(new Error('Offline Android test'));
                const { nativePromise } = window.Capacitor;
                window.Capacitor.nativePromise = function (plugin, method, ...rest) {
                    return (plugin === 'CapacitorHttp' || plugin === 'AndroidHttp') && method === 'request'
                        ? Promise.reject(new Error('Offline Android test')) : nativePromise.call(this, plugin, method, ...rest);
                };
                const find = vnode => {
                    if (vnode?.component?.type?.name === 'Watch') return vnode.component.proxy;
                    for (const child of [vnode?.component?.subTree, ...Array.isArray(vnode?.children) ? vnode.children : []]) {
                        const match = child && find(child);
                        if (match) return match;
                    }
                };
                window.testWatch = () => find(document.querySelector('#app').__vue_app__._container._vnode);
            })()
            """);
    }

    /** Replaces the Watch page's video with a local one, once its own load has failed. Needs {@link #goOffline}. */
    static void loadTestVideo(WebView view, String title, int seconds) throws Exception {
        await(view, "!!testWatch() && testWatch().onMountedRun && testWatch().preparingVideoLoadGeneration === null");
        String media;
        try (InputStream input = InstrumentationRegistry.getInstrumentation().getContext().getAssets().open("demo.webm")) {
            media = Base64.encodeToString(YtDlpFiles.read(input, 1024 * 1024), Base64.NO_WRAP);
        }
        evaluate(view, """
            (() => {
                const watch = testWatch();
                watch.videoLoadGeneration++;
                Object.assign(watch, { isLoading: false, ytDlpStreamsPending: false, errorMessage: null,
                    isUpcoming: false, isLive: false, localFilePlayback: true, activeFormat: 'legacy',
                    videoTitle: 'TITLE', videoLengthSeconds: SECONDS,
                    legacyFormats: [{ itag: 0, qualityLabel: 'Test', mimeType: 'video/webm',
                        width: 320, height: 180, bitrate: 0, localFile: true, url: 'data:video/webm;base64,MEDIA' }] });
            })()
            """.replace("TITLE", title).replace("SECONDS", String.valueOf(seconds)).replace("MEDIA", media));
        await(view, "document.querySelector('.ftVideoPlayer video')?.readyState >= 2");
    }

    /** One finger on the touchscreen. The short MotionEvent.obtain overloads leave the tool type unknown. */
    static MotionEvent touchEvent(long downTime, long eventTime, int action, float x, float y) {
        MotionEvent.PointerProperties properties = new MotionEvent.PointerProperties();
        properties.id = 0;
        properties.toolType = MotionEvent.TOOL_TYPE_FINGER;
        MotionEvent.PointerCoords coordinates = new MotionEvent.PointerCoords();
        coordinates.x = x;
        coordinates.y = y;
        coordinates.pressure = 1;
        coordinates.size = 1;
        return MotionEvent.obtain(downTime, eventTime, action,
            1, new MotionEvent.PointerProperties[] {properties},
            new MotionEvent.PointerCoords[] {coordinates}, 0, 0, 1, 1, 0, 0,
            InputDevice.SOURCE_TOUCHSCREEN, 0);
    }

    /** Keeps Android 13 and later from covering the app with the permission's dialog. */
    static void grantNotifications() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        instrumentation.getUiAutomation().grantRuntimePermission(
            instrumentation.getTargetContext().getPackageName(), Manifest.permission.POST_NOTIFICATIONS);
    }

    /**
     * Dismisses the first-run tutorial if startup shows it. Startup marks a
     * pending tutorial 'new' before it renders .app and shows the tutorial
     * afterwards. Existing installs skip it without setting the key.
     */
    static void dismissTutorial(WebView view) throws Exception {
        await(view, "!!document.querySelector('.app')", 60000);
        await(view, "localStorage.getItem('opentubex.tutorial.audience') !== 'new' || " +
            "!!document.querySelector('.tutorialSkip button')");
        evaluate(view, "document.querySelector('.tutorialSkip button')?.click()");
        await(view, "!document.querySelector('.tutorialOverlay')");
    }
}
