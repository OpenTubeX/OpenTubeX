package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.app.UiAutomation;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.os.ParcelFileDescriptor;
import android.view.Display;
import android.webkit.WebView;
import android.view.WindowManager;
import android.view.OrientationEventListener;
import android.view.Surface;

import androidx.test.core.app.ActivityScenario;
import androidx.lifecycle.Lifecycle;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import java.io.InputStream;
import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class RotationFullscreenTest {
    @Test
    public void fullscreenKeepsTheSystemRotationAnimation() {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> assertEquals(
                "Fullscreen must preserve Android's rotating transition",
                WindowManager.LayoutParams.ROTATION_ANIMATION_ROTATE,
                activity.getWindow().getAttributes().rotationAnimation));
        }
    }

    @Test
    public void rotationRequestKeepsTheOldFrameUntilConfigurationArrives() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            CountDownLatch painted = new CountDownLatch(1);
            AtomicReference<WebViewRotationFrame> guard = new AtomicReference<>();
            AtomicReference<Boolean> blockedBeforeRun = new AtomicReference<>();
            AtomicReference<Boolean> releasedAfterRun = new AtomicReference<>();
            scenario.onActivity(activity -> {
                WebView webView = activity.getBridge().getWebView();
                guard.set(new WebViewRotationFrame(webView, true));
                // This test isolates the configuration gate from renderer startup
                // speed. The production deadline is covered separately below.
                webView.removeCallbacks(guard.get());
                webView.postVisualStateCallback(0, new WebView.VisualStateCallback() {
                    @Override public void onComplete(long requestId) {
                        // Rendering the old portrait viewport must not release
                        // the snapshot guard before the configuration changes.
                        blockedBeforeRun.set(!guard.get().onPreDraw());
                        guard.get().run();
                        releasedAfterRun.set(guard.get().onPreDraw());
                        painted.countDown();
                    }
                });
            });
            try {
                assertTrue("Chromium must acknowledge the pending frame", painted.await(5, TimeUnit.SECONDS));
                assertEquals("Old portrait frame must not release the guard", Boolean.TRUE, blockedBeforeRun.get());
                assertEquals("run() must release the guard", Boolean.TRUE, releasedAfterRun.get());
            } finally {
                scenario.onActivity(activity -> guard.get().run());
            }
        }
    }

    @Test
    public void rotationRequestReleasesTheGuardWhenNoConfigurationArrives() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            CountDownLatch checked = new CountDownLatch(1);
            AtomicReference<Boolean> released = new AtomicReference<>();
            scenario.onActivity(activity -> {
                WebView webView = activity.getBridge().getWebView();
                WebViewRotationFrame guard = new WebViewRotationFrame(webView, true);
                // Both callbacks use the UI queue, so a slow emulator cannot run
                // this check ahead of the guard's 500 ms deadline.
                webView.postDelayed(() -> {
                    released.set(guard.onPreDraw());
                    guard.run();
                    checked.countDown();
                }, 750);
            });
            assertTrue("The UI queue must complete the deadline check", checked.await(5, TimeUnit.SECONDS));
            assertEquals("A denied rotation must not freeze drawing", Boolean.TRUE, released.get());
        }
    }

    @Test
    public void unsupportedOrientationSensorsAreRejectedAndStayDisabledOnResume() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            Field listenerField = AndroidUiPlugin.class.getDeclaredField("deviceRotationListener");
            Field enabledField = AndroidUiPlugin.class.getDeclaredField("deviceRotationEnabled");
            listenerField.setAccessible(true);
            enabledField.setAccessible(true);
            scenario.onActivity(activity -> {
                AndroidUiPlugin plugin = (AndroidUiPlugin) activity.getBridge().getPlugin("AndroidUi").getInstance();
                boolean[] enabled = { false };
                boolean[] rejected = { false };
                OrientationEventListener unsupported = new OrientationEventListener(activity) {
                    @Override public boolean canDetectOrientation() { return false; }
                    @Override public void enable() { enabled[0] = true; }
                    @Override public void onOrientationChanged(int orientation) { }
                };
                try {
                    listenerField.set(plugin, unsupported);
                    plugin.setDeviceRotationEnabled(new com.getcapacitor.PluginCall(null, "AndroidUi", "test",
                        "setDeviceRotationEnabled", new com.getcapacitor.JSObject().put("enabled", true)) {
                        @Override public void resolve() { }
                        @Override public void reject(String message) { rejected[0] = true; }
                    });
                    assertTrue("Unsupported sensors must reject the bridge call", rejected[0]);
                    assertFalse("Unsupported sensors must not stay enabled", enabledField.getBoolean(plugin));
                    plugin.handleOnResume();
                    assertFalse("Unsupported sensors must not be enabled on resume", enabled[0]);
                } catch (IllegalAccessException error) {
                    throw new AssertionError(error);
                } finally {
                    unsupported.disable();
                }
            });
        }
    }

    @Test
    public void physicalRotationRechecksTheCurrentDisplayOrientationBasis() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            Field listenerField = AndroidUiPlugin.class.getDeclaredField("deviceRotationListener");
            Field landscapeField = AndroidUiPlugin.class.getDeclaredField("deviceLandscape");
            listenerField.setAccessible(true);
            landscapeField.setAccessible(true);
            scenario.onActivity(activity -> {
                AndroidUiPlugin plugin = (AndroidUiPlugin) activity.getBridge().getPlugin("AndroidUi").getInstance();
                Configuration configuration = activity.getResources().getConfiguration();
                int originalOrientation = configuration.orientation;
                try {
                    int rotation = activity.getWindowManager().getDefaultDisplay().getRotation();
                    configuration.orientation = rotation == Surface.ROTATION_90 || rotation == Surface.ROTATION_270
                        ? Configuration.ORIENTATION_LANDSCAPE : Configuration.ORIENTATION_PORTRAIT;
                    plugin.setDeviceRotationEnabled(new com.getcapacitor.PluginCall(null, "AndroidUi", "test",
                        "setDeviceRotationEnabled", new com.getcapacitor.JSObject().put("enabled", true)) {
                        @Override public void resolve() { }
                    });
                    OrientationEventListener listener = (OrientationEventListener) listenerField.get(plugin);
                    listener.onOrientationChanged(90);
                    assertEquals(Boolean.TRUE, landscapeField.get(plugin));
                    // Simulate switching to a display with the opposite natural basis.
                    configuration.orientation = configuration.orientation == Configuration.ORIENTATION_PORTRAIT
                        ? Configuration.ORIENTATION_LANDSCAPE : Configuration.ORIENTATION_PORTRAIT;
                    listener.onOrientationChanged(90);
                    assertEquals("The same sensor angle must use the updated display basis",
                        Boolean.FALSE, landscapeField.get(plugin));
                } catch (IllegalAccessException error) {
                    throw new AssertionError(error);
                } finally {
                    configuration.orientation = originalOrientation;
                    plugin.handleOnPause();
                }
            });
        }
    }

    @Test
    public void manualDisplayRotationEntersFullscreenWithoutOverridingTheSystemLock() throws Exception {
        verifyRotationFullscreen(false);
    }

    @Test
    public void physicalRotationCanOverrideTheSystemLockWhenEnabled() throws Exception {
        org.junit.Assume.assumeTrue("Requires the emulator accelerometer host driver",
            "true".equals(InstrumentationRegistry.getArguments().getString("physicalRotationTest")));
        // The host turns the device sideways after the physical-inline marker,
        // then upright while backgrounded after the physical-fullscreen marker.
        verifyRotationFullscreen(true);
    }

    private void verifyRotationFullscreen(boolean physicalRotation) throws Exception {
        boolean swipeExit = "true".equals(InstrumentationRegistry.getArguments().getString("swipeExit"));
        String media;
        try (InputStream input = InstrumentationRegistry.getInstrumentation().getContext()
            .getAssets().open("demo.webm")) {
            media = android.util.Base64.encodeToString(YtDlpFiles.read(input, 1024 * 1024), android.util.Base64.NO_WRAP);
        }
        String autoRotate = shell("settings get system accelerometer_rotation");
        String userRotation = shell("settings get system user_rotation");
        Display display = InstrumentationRegistry.getInstrumentation().getTargetContext()
            .getSystemService(WindowManager.class).getDefaultDisplay();
        int originalRotation = display.getRotation();
        // Tablets are usually landscape at rotation 0. Their portrait rotation is
        // 270 unless the device reverses its default rotations, which 90 covers too.
        boolean naturalLandscape = display.getMode().getPhysicalWidth() > display.getMode().getPhysicalHeight();
        int portraitRotation = naturalLandscape ? UiAutomation.ROTATION_FREEZE_270 : UiAutomation.ROTATION_FREEZE_0;
        int landscapeRotation = naturalLandscape ? UiAutomation.ROTATION_FREEZE_0 : UiAutomation.ROTATION_FREEZE_90;
        try {
            shell("settings put system accelerometer_rotation 0");
            assertTrue(InstrumentationRegistry.getInstrumentation().getUiAutomation().setRotation(portraitRotation));
            if (physicalRotation) {
                // UiAutomation unfreeze enables system auto-rotate as a side effect.
                // Release its forced display rotation, then restore the portrait lock.
                // Window manager can apply the unfreeze after setRotation returns, which
                // would undo a lock set right away and leave the display following the
                // sensor, so wait for it before locking.
                assertTrue(InstrumentationRegistry.getInstrumentation().getUiAutomation().setRotation(UiAutomation.ROTATION_UNFREEZE));
                awaitUserRotation("free", null);
                shell("cmd window user-rotation lock " + portraitRotation);
                awaitUserRotation("lock " + portraitRotation, "0");
            }
            try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
                // Video keeps the main thread from idling, so later checks run on the
                // activity directly instead of through ActivityScenario's idle wait.
                // It handles rotation itself and keeps this instance.
                AtomicReference<MainActivity> reference = new AtomicReference<>();
                scenario.onActivity(reference::set);
                MainActivity main = reference.get();
                WebView view = main.getBridge().getWebView();
                awaitCondition(view, "!!document.querySelector('.tabContent[aria-hidden=\"false\"]') && !!document.querySelector('.profileTrigger')");
                // A hidden but mounted tutorial still locks the page, which hides its native scrollbar.
                TutorialTestHelper.dismissIfPending(view);
                evaluate(view, """
                    (() => {
                        const app = document.querySelector('#app').__vue_app__.config.globalProperties;
                        const values = { EnterFullscreenOnDisplayRotate: true, FullscreenRotationIgnoresSystemLock: false,
                            EnableMobileFullscreenSwipe: true,
                            VideoPlaybackEngine: 'built-in',
                            AutoplayVideos: false, UseSponsorBlock: false, UseReturnYouTubeDislikes: false,
                            UiScale: 100, CapacitorLayoutMode: 'phone', ScrollMiniPlayerEnabled: true };
                        window.__rotationSettings = Object.fromEntries(Object.keys(values).map(
                            key => [key, structuredClone(app.$store.getters['get' + key])]
                        ));
                        for (const [key, value] of Object.entries(values)) app.$store.commit('set' + key, value);
                        window.__rotationFetch = window.fetch;
                        window.fetch = (url, options) => String(url).startsWith('https://localhost/')
                            ? window.__rotationFetch(url, options) : Promise.reject(new Error('Offline rotation test'));
                        const root = document.querySelector('#app').__vue_app__._container._vnode.component;
                        const routerKey = Object.getOwnPropertySymbols(root.provides).find(key =>
                            typeof root.provides[key]?.push === 'function' && typeof root.provides[key]?.resolve === 'function');
                        window.__rotationRouter = root.provides[routerKey];
                        window.__rotationRouter.push('/watch/jNQXAC9IVRw');
                        window.__rotationWatch = () => {
                            const find = vnode => {
                                if (vnode?.component?.type?.name === 'Watch') return vnode.component.proxy;
                                const subtree = vnode?.component?.subTree;
                                if (subtree) { const match = find(subtree); if (match) return match; }
                                for (const child of Array.isArray(vnode?.children) ? vnode.children : []) {
                                    const match = find(child); if (match) return match;
                                }
                            };
                            return find(document.querySelector('#app').__vue_app__._container._vnode);
                        };
                    })()
                    """);
                try {
                    assertEquals("Fixture setup", "\"function\"", evaluate(view, "typeof window.__rotationWatch"));
                    awaitCondition(view, "!!window.__rotationWatch() && window.__rotationWatch().preparingVideoLoadGeneration === null");
                    evaluate(view, """
                        (() => {
                            const watch = window.__rotationWatch();
                            watch.videoLoadGeneration++;
                            Object.assign(watch, { isLoading: false, ytDlpStreamsPending: false, errorMessage: null,
                                isUpcoming: false, isLive: false, localFilePlayback: true, activeFormat: 'legacy',
                                videoTitle: 'Rotation test', videoLengthSeconds: 60,
                                legacyFormats: [{ itag: 0, qualityLabel: 'Test', mimeType: 'video/webm',
                                    width: 320, height: 180, bitrate: 0, localFile: true, url: 'data:video/webm;base64,MEDIA' }] });
                        })()
                        """.replace("MEDIA", media));
                    awaitCondition(view, "document.querySelector('.ftVideoPlayer video')?.readyState >= 2");
                    // As tall as a page with recommendations and comments, which
                    // the offline fixture leaves out.
                    evaluate(view, "document.querySelector('.videoLayout').style.minBlockSize = '6000px'");
                    assertInlinePortrait(main, view);

                    // Android's rotation suggestion button changes the user-selected
                    // display rotation while accelerometer rotation remains disabled.
                    if (physicalRotation) {
                        android.util.Log.i("OpenTubeXRotationTest", "physical-inline");
                        long deadline = android.os.SystemClock.uptimeMillis() + 15000;
                        while (!shell("logcat -d -s OpenTubeXRotationTest:I '*:S'").contains("physical-landscape-ready")) {
                            assertTrue("Host turns the device sideways", android.os.SystemClock.uptimeMillis() < deadline);
                            Thread.sleep(100);
                        }
                        assertInlinePortrait(main, view);
                        evaluate(view, "document.querySelector('#app').__vue_app__.config.globalProperties.$store.commit('setFullscreenRotationIgnoresSystemLock', true)");
                    } else {
                        assertTrue(InstrumentationRegistry.getInstrumentation().getUiAutomation().setRotation(landscapeRotation));
                    }
                    awaitCondition(view, "innerWidth > innerHeight");
                    awaitCondition(view, "!!document.querySelector('.videoLayout:popover-open .ftVideoPlayer.fullWindow')");
                    awaitPageScrollbarEnabled(main, view, false);
                    awaitCondition(view, "(() => { const rect = document.querySelector('.ftVideoPlayer').getBoundingClientRect(); return rect.width >= innerWidth - 2 && rect.height >= innerHeight - 2; })()");
                    onMain(main, activity -> assertEquals("Only the explicit opt-in may force landscape",
                        physicalRotation, activity.getRequestedOrientation() == ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE));
                    assertEquals("0", shell("settings get system accelerometer_rotation"));
                    if (swipeExit) {
                        // Swipe the center so side brightness/volume gestures do not intercept.
                        int[] size = new int[2];
                        onMain(main, activity -> {
                            size[0] = view.getWidth();
                            size[1] = view.getHeight();
                        });
                        shell("input swipe " + size[0] / 2 + " " + size[1] / 3 + " "
                            + size[0] / 2 + " " + size[1] * 4 / 5 + " 300");
                    } else if (physicalRotation) {
                        scenario.moveToState(Lifecycle.State.CREATED);
                        android.util.Log.i("OpenTubeXRotationTest", "physical-fullscreen");
                        // Let the host turn the device upright while sensing is paused.
                        Thread.sleep(1000);
                        scenario.moveToState(Lifecycle.State.RESUMED);
                    } else {
                        assertTrue(InstrumentationRegistry.getInstrumentation().getUiAutomation().setRotation(portraitRotation));
                    }
                    awaitCondition(view, "!document.body.classList.contains('playerFullWindow')");
                    awaitPageScrollbarEnabled(main, view, true);
                    assertInlinePortrait(main, view);
                    // The page is still at its top, so leaving fullscreen must not
                    // dock the player, as it did when it measured the full window
                    // player before it returned to the page.
                    assertEquals("Leaving fullscreen keeps the player in the page", "false",
                        evaluate(view, "!!document.querySelector('.ftVideoPlayer.scrollMiniPlayer')"));
                    if (swipeExit) {
                        Thread.sleep(1000);
                        assertEquals("Swipe must not enter native fullscreen or reopen rotation fullscreen", "false",
                            evaluate(view, "!!document.fullscreenElement || !!document.querySelector('.videoLayout:popover-open')"));
                    }
                    if (physicalRotation) {
                        onMain(main, activity -> assertEquals("Restore the user's orientation policy",
                            ActivityInfo.SCREEN_ORIENTATION_USER, activity.getRequestedOrientation()));
                    }
                } finally {
                    onMain(main, activity -> activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_USER));
                    evaluate(view, """
                        (() => {
                            const app = document.querySelector('#app').__vue_app__.config.globalProperties;
                            for (const [key, value] of Object.entries(window.__rotationSettings ?? {})) app.$store.commit('set' + key, value);
                            window.fetch = window.__rotationFetch;
                            window.__rotationRouter.push('/history');
                            delete window.__rotationSettings;
                            delete window.__rotationFetch;
                            delete window.__rotationWatch;
                            delete window.__rotationRouter;
                        })()
                        """);
                }
            }
        } finally {
            try {
                InstrumentationRegistry.getInstrumentation().getUiAutomation().setRotation(
                    "1".equals(autoRotate) ? UiAutomation.ROTATION_UNFREEZE : originalRotation);
            } finally {
                try {
                    restoreSetting("user_rotation", userRotation);
                } finally {
                    restoreSetting("accelerometer_rotation", autoRotate);
                }
            }
        }
    }

    private static void awaitPageScrollbarEnabled(MainActivity main, WebView view,
        boolean enabled) throws Exception {
        // The DOM update precedes the bridge worker and its native UI-thread
        // update. Main-looper idleness alone does not drain the bridge queue.
        AtomicReference<Boolean> actual = new AtomicReference<>();
        long deadline = android.os.SystemClock.uptimeMillis() + 5000;
        do {
            onMain(main, activity -> actual.set(view.isVerticalScrollBarEnabled()));
            if (actual.get() == enabled) return;
            Thread.sleep(100);
        } while (android.os.SystemClock.uptimeMillis() < deadline);
        assertEquals("Native page scrollbar follows fullscreen state", Boolean.valueOf(enabled), actual.get());
    }

    /** Waits for window manager's user rotation and, if given, the auto-rotate setting. */
    private static void awaitUserRotation(String expected, String autoRotate) throws Exception {
        long deadline = android.os.SystemClock.uptimeMillis() + 5000;
        for (;;) {
            String actual = shell("cmd window user-rotation");
            String setting = shell("settings get system accelerometer_rotation");
            if (expected.equals(actual) && (autoRotate == null || autoRotate.equals(setting))) return;
            assertTrue("User rotation " + actual + " with accelerometer_rotation " + setting + " must become " + expected
                + (autoRotate == null ? "" : " with " + autoRotate), android.os.SystemClock.uptimeMillis() < deadline);
            Thread.sleep(50);
        }
    }

    private static String shell(String command) throws Exception {
        try (InputStream input = new ParcelFileDescriptor.AutoCloseInputStream(
            InstrumentationRegistry.getInstrumentation().getUiAutomation().executeShellCommand(command))) {
            return new String(YtDlpFiles.read(input, 4096), StandardCharsets.UTF_8).trim();
        }
    }

    private static void restoreSetting(String name, String value) throws Exception {
        shell("settings " + ("null".equals(value) ? "delete system " + name : "put system " + name + " " + value));
    }

    private static void assertInlinePortrait(MainActivity main, WebView view) throws Exception {
        assertEquals("Inline playback must not open fullscreen", "false",
            evaluate(view, "!!document.querySelector('.videoLayout:popover-open')"));
        onMain(main, activity -> {
            assertFalse("Inline playback must not force landscape",
                activity.getRequestedOrientation() == ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        });
        awaitCondition(view, "innerHeight > innerWidth");
        // A busy device can resize the WebView before it delivers the
        // activity's configuration change.
        AtomicReference<Integer> orientation = new AtomicReference<>();
        long deadline = android.os.SystemClock.uptimeMillis() + 5000;
        do {
            onMain(main, activity -> orientation.set(activity.getResources().getConfiguration().orientation));
            if (orientation.get() == Configuration.ORIENTATION_PORTRAIT) return;
            Thread.sleep(100);
        } while (android.os.SystemClock.uptimeMillis() < deadline);
        assertEquals("The activity's configuration follows the portrait WebView",
            Integer.valueOf(Configuration.ORIENTATION_PORTRAIT), orientation.get());
    }

    private static void onMain(MainActivity main, ActivityScenario.ActivityAction<MainActivity> action) {
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> action.perform(main));
    }

    private static String evaluate(WebView view, String script) throws Exception {
        AtomicReference<String> result = new AtomicReference<>();
        CountDownLatch evaluated = new CountDownLatch(1);
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> view.evaluateJavascript(script, value -> {
            result.set(value);
            evaluated.countDown();
        }));
        assertTrue("JavaScript responds", evaluated.await(15, TimeUnit.SECONDS));
        return result.get();
    }

    private static void awaitCondition(WebView view, String script) throws Exception {
        long deadline = android.os.SystemClock.uptimeMillis() + 15000;
        while (android.os.SystemClock.uptimeMillis() < deadline) {
            if ("true".equals(evaluate(view, script))) return;
            Thread.sleep(100);
        }
        assertEquals(script + " (state: " + evaluate(view, "JSON.stringify({ route: location.hash, scroll: scrollY, height: document.scrollingElement.scrollHeight, player: document.querySelector('.ftVideoPlayer')?.getBoundingClientRect().toJSON(), state: (()=>{ const state = window.__rotationWatch?.()?.$refs.player?.$?.setupState; return state && { mini: state.scrollMiniPlayerActive, fullWindow: state.fullWindowEnabled, fullscreen: state.isFullscreen, active: state.isActiveTab }; })() })") + ")",
            "true", evaluate(view, script));
    }
}
