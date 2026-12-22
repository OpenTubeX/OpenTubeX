package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.view.PixelCopy;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.webkit.WebView;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.File;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

@RunWith(AndroidJUnit4.class)
public class WebViewScreenshotTest {
    @Test
    public void materialFieldsAndSwitchesKeepNativeTouchSizingAcrossLayoutsAndZoom() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<WebView> view = new AtomicReference<>();
            scenario.onActivity(activity -> view.set(activity.getBridge().getWebView()));
            WebView webView = view.get();
            awaitCondition(webView, "!!document.querySelector('.app.capacitorTabs')");
            TutorialTestHelper.dismissIfPending(webView);
            evaluate(webView, """
                (async () => {
                    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store;
                    await store.dispatch('updateEnableDownloads', true);
                    await store.dispatch('showSettingsWindow');
                })()
                """);
            awaitCondition(webView, "!!document.querySelector('.settingsMenu [data-section=\"download\"]')");
            evaluate(webView, "document.querySelector('.settingsMenu [data-section=\"download\"]').click()");
            awaitCondition(webView, "!!document.querySelector('.downloadFieldGrid input') && !document.querySelector('.settings-window-enter-active')");
            for (String layout : new String[] {"phone", "tablet"}) {
                for (int scale : new int[] {100, 95}) {
                    evaluate(webView, String.format("""
                        (async () => {
                            window.__materialSizingReady = false;
                            const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store;
                            await store.dispatch('updateCapacitorLayoutMode', '%s');
                            await store.dispatch('updateUiScale', %d);
                            requestAnimationFrame(() => requestAnimationFrame(() => { window.__materialSizingReady = true; }));
                        })()
                        """, layout, scale));
                    awaitCondition(webView, "window.__materialSizingReady");
                    JSONObject geometry = new JSONObject((String) new JSONTokener(evaluate(webView, """
                        JSON.stringify((() => {
                            const input = document.querySelector('.downloadFieldGrid input');
                            const select = document.querySelector('.downloadFieldGrid .select-text');
                            const label = document.querySelector('[data-setting-key="enableDownloads"] .switch-label');
                            const track = getComputedStyle(label.querySelector('.switch-label-text'), '::before');
                            const thumb = getComputedStyle(label.querySelector('.switch-thumb'));
                            const hint = input.closest('.ft-input-component').querySelector('.supportingText');
                            return {
                                inputHeight: parseFloat(getComputedStyle(input).height),
                                selectHeight: parseFloat(getComputedStyle(select).height),
                                switchHeight: parseFloat(getComputedStyle(label).minHeight),
                                trackWidth: parseFloat(track.width), trackHeight: parseFloat(track.height),
                                thumbWidth: parseFloat(thumb.width),
                                hintOverflow: hint.scrollWidth - hint.clientWidth
                            };
                        })())
                        """)).nextValue());
                    String context = layout + " at " + scale + "%: " + geometry;
                    assertEquals(context, 56, geometry.getDouble("inputHeight"), 0.1);
                    assertEquals(context, 56, geometry.getDouble("selectHeight"), 0.1);
                    assertTrue(context, geometry.getDouble("switchHeight") >= 48);
                    assertEquals(context, 52, geometry.getDouble("trackWidth"), 0.1);
                    assertEquals(context, 32, geometry.getDouble("trackHeight"), 0.1);
                    assertEquals(context, 24, geometry.getDouble("thumbWidth"), 0.1);
                    assertTrue(context, geometry.getDouble("hintOverflow") <= 1);
                }
            }
        }
    }

    @Test
    public void longFeedReleasesCardsAndPreservesGeometryThroughLayoutAndFiltering() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<WebView> view = new AtomicReference<>();
            scenario.onActivity(activity -> view.set(activity.getBridge().getWebView()));
            WebView webView = view.get();
            awaitCondition(webView, "!!document.querySelector('.app')");
            seedSubscriptionFeed(webView);
            try {
                awaitCondition(webView, "!!document.querySelector('[data-subscription-feed-tab=\"all\"]')");
                evaluate(webView, "document.querySelector('[data-subscription-feed-tab=\"all\"]').click()");
                awaitCondition(webView, "!!document.querySelector('.newFeedTab') && document.querySelectorAll('.ft-list-video').length > 0");
                // A fresh WebView profile can show the first-run tutorial over the feed.
                TutorialTestHelper.dismissIfPending(webView);

                evaluate(webView, "window.__firstCard = document.querySelector('.ft-list-video'); window.scrollTo(0, document.documentElement.scrollHeight)");
                awaitCondition(webView, "!window.__firstCard.isConnected && document.querySelectorAll('.ft-list-video').length > 0 && document.querySelectorAll('.ft-list-video').length < 20");
                assertFeedLayoutChange(webView, "document.querySelector('#app').__vue_app__.config.globalProperties.$store.commit('setListType', 'list')");
                assertFeedLayoutChange(webView, "document.querySelector('#app').__vue_app__.config.globalProperties.$store.commit('setListType', 'grid')");
                assertFeedLayoutChange(webView, "document.querySelector('.autoGrid').style.inlineSize = '73.25%'");
                assertFeedLayoutChange(webView, "document.querySelector('.autoGrid').style.inlineSize = ''");
                evaluate(webView, """
                    (() => {
                        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store;
                        // Refreshes keep cached uploads older than every one they return, so this
                        // upload predates the seeded ones to leave it alone in the feed.
                        store.dispatch('updateSubscriptionVideosCacheByChannel', {
                            channelId: 'UCaaaaaaaaaaaaaaaaaaaaaa',
                            videos: [{videoId:'shortened01',title:'Shortened feed',author:'Test channel',authorId:'UCaaaaaaaaaaaaaaaaaaaaaa',
                                published:Date.now() - 100 * 3600000,viewCount:1,lengthSeconds:120,type:'video',isNewInSubscriptionFeed:true}]
                        });
                    })()
                    """);
                awaitCondition(webView, "document.querySelectorAll('.ft-list-video').length === 1 && document.body.textContent.includes('Shortened feed')");
                awaitCondition(webView, "window.scrollY <= Math.max(0, document.documentElement.scrollHeight - window.innerHeight) + 1");
            } finally {
                removeSubscriptionFeedSeed(webView);
            }
        }
    }

    @Test
    public void thumbnailTimesOutBeforeVisualStateAndIgnoresLateCallback() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<WebView> view = new AtomicReference<>();
            AtomicReference<WebView.VisualStateCallback> delayedCallback = new AtomicReference<>();
            AtomicBoolean delayVisualState = new AtomicBoolean(true);
            scenario.onActivity(activity -> {
                WebView webView = new WebView(activity) {
                    @Override public void postVisualStateCallback(long requestId, VisualStateCallback callback) {
                        if (delayVisualState.get()) delayedCallback.set(callback);
                        else super.postVisualStateCallback(requestId, callback);
                    }
                };
                webView.getSettings().setJavaScriptEnabled(true);
                webView.loadDataWithBaseURL("https://localhost", "<body style='margin:0;background:lime'></body>",
                    "text/html", "UTF-8", null);
                activity.addContentView(webView, new ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                view.set(webView);
            });
            WebView webView = view.get();
            try {
                awaitCondition(webView, "document.body?.style.background === 'lime'");
                CountDownLatch timedOut = new CountDownLatch(1);
                CountDownLatch duplicateCompletion = new CountDownLatch(1);
                AtomicInteger completions = new AtomicInteger();
                AtomicReference<Exception> error = new AtomicReference<>();
                scenario.onActivity(activity -> WebViewScreenshot.capture(activity, webView, 0.1, 0.3, 320, 180,
                    bitmap -> {
                        bitmap.recycle();
                        if (completions.incrementAndGet() > 1) duplicateCompletion.countDown();
                    }, failure -> {
                        error.set(failure);
                        if (completions.incrementAndGet() > 1) duplicateCompletion.countDown();
                        timedOut.countDown();
                    }));
                assertNotNull("The visual-state callback was requested", delayedCallback.get());
                assertTrue("Capture must time out even if visual state never completes", timedOut.await(4, TimeUnit.SECONDS));
                assertTrue(error.get().getMessage(), error.get().getMessage().contains("Timed out"));

                AtomicReference<Exception> retryError = new AtomicReference<>();
                AtomicReference<Integer> retryPixel = new AtomicReference<>();
                scenario.onActivity(activity -> {
                    delayVisualState.set(false);
                    delayedCallback.get().onComplete(0);
                });
                // A starved emulator can miss the two-second frame deadline on a
                // working capture too, so only a capture that never succeeds fails.
                for (int attempt = 0; attempt < 3; attempt++) {
                    CountDownLatch retried = new CountDownLatch(1);
                    retryError.set(null);
                    scenario.onActivity(activity -> WebViewScreenshot.capture(activity, webView, 0.1, 0.3, 320, 180,
                        bitmap -> {
                            retryPixel.set(bitmap.getPixel(160, 90));
                            bitmap.recycle();
                            retried.countDown();
                        }, failure -> { retryError.set(failure); retried.countDown(); }));
                    assertTrue("A subsequent capture completes", retried.await(10, TimeUnit.SECONDS));
                    if (retryError.get() == null) break;
                }
                assertEquals(null, retryError.get());
                assertTrue("Retry captures the green page", Color.green(retryPixel.get()) > 220);
                assertTrue("The late callback cannot complete capture again", !duplicateCompletion.await(250, TimeUnit.MILLISECONDS));
                assertEquals(1, completions.get());
            } finally {
                scenario.onActivity(activity -> {
                    ((ViewGroup) webView.getParent()).removeView(webView);
                    webView.destroy();
                });
            }
        }
    }

    @Test
    public void thumbnailWaitsForCommittedFrameWhenDrawingIsDelayed() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<WebView> view = new AtomicReference<>();
            scenario.onActivity(activity -> view.set(activity.getBridge().getWebView()));
            WebView webView = view.get();
            awaitCondition(webView, "!!document.querySelector('.app')");
            evaluate(webView, """
                window.__delayedPreview = document.createElement('div');
                window.__delayedPreview.style.cssText = 'position:fixed;inset:0;background:black;z-index:2147483647';
                document.body.append(window.__delayedPreview);
                """);
            AtomicReference<Exception> error = new AtomicReference<>();
            AtomicReference<Integer> pixel = new AtomicReference<>();
            boolean capturedBeforeDraw = false;
            try {
                // A starved emulator can miss the capture's two-second frame deadline,
                // and HWUI abandons a readback after waiting 500 ms for the GPU. Neither
                // shows which frame a capture copies, so repeat the whole check.
                for (int check = 0; check < 3; check++) {
                    evaluate(webView, "window.__delayedPreview.style.background = 'black'");
                    // The black baseline only sets up the delayed capture below.
                    for (int attempt = 0; attempt < 3; attempt++) {
                        CountDownLatch baseline = new CountDownLatch(1);
                        error.set(null);
                        scenario.onActivity(activity -> WebViewScreenshot.capture(activity, webView, 0.1, 0.3, 320, 180,
                            bitmap -> {
                                pixel.set(bitmap.getPixel(160, 90));
                                bitmap.recycle();
                                baseline.countDown();
                            }, failure -> { error.set(failure); baseline.countDown(); }));
                        assertTrue(baseline.await(10, TimeUnit.SECONDS));
                        if (error.get() == null) break;
                    }
                    assertEquals(null, error.get());
                    assertEquals(Color.BLACK, (int) pixel.get());

                    AtomicBoolean drawingAllowed = new AtomicBoolean(false);
                    ViewTreeObserver.OnPreDrawListener delayDraw = drawingAllowed::get;
                    CountDownLatch captured = new CountDownLatch(1);
                    try {
                        scenario.onActivity(activity -> {
                            webView.getViewTreeObserver().addOnPreDrawListener(delayDraw);
                            webView.evaluateJavascript("window.__delayedPreview.style.background = 'lime'", ignored ->
                                WebViewScreenshot.capture(activity, webView, 0.1, 0.3, 320, 180,
                                    bitmap -> {
                                        pixel.set(bitmap.getPixel(160, 90));
                                        bitmap.recycle();
                                        captured.countDown();
                                    }, failure -> { error.set(failure); captured.countDown(); }));
                        });
                        // Animation callbacks still run while pre-draw cancels submission.
                        capturedBeforeDraw = captured.await(500, TimeUnit.MILLISECONDS);
                        webView.post(() -> {
                            drawingAllowed.set(true);
                            webView.invalidate();
                        });
                        assertTrue(captured.await(10, TimeUnit.SECONDS));
                    } finally {
                        webView.post(() -> drawingAllowed.set(true));
                        scenario.onActivity(activity -> webView.getViewTreeObserver().removeOnPreDrawListener(delayDraw));
                    }
                    if (!isCaptureTimeout(error.get())) break;
                }
                assertEquals(null, error.get());
                assertTrue("Capture must wait until the new frame can be submitted", !capturedBeforeDraw);
                assertTrue("Capture shows the newly committed green frame", Color.green(pixel.get()) > 220);
            } finally {
                scenario.onActivity(activity -> webView.evaluateJavascript("window.__delayedPreview.remove()", null));
            }
        }
    }

    private static boolean isCaptureTimeout(Exception error) {
        return error != null && ("Timed out waiting for a rendered frame".equals(error.getMessage())
            || ("PixelCopy failed: " + PixelCopy.ERROR_TIMEOUT).equals(error.getMessage()));
    }

    @Test
    public void thumbnailWaitsForNewlyPresentedTabToPaint() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<WebView> view = new AtomicReference<>();
            scenario.onActivity(activity -> view.set(activity.getBridge().getWebView()));
            WebView webView = view.get();
            awaitCondition(webView, "!!document.querySelector('.app')");
            evaluate(webView, """
                window.__tabPreviewPixels = null;
                (async () => {
                    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store;
                    const originalScale = store.state.settings.uiScale;
                    const stage = document.createElement('div');
                    stage.style.cssText = 'position:fixed;inset:0;background:black;z-index:2147483647';
                    const tab = document.createElement('div');
                    tab.style.cssText = 'position:absolute;inset:0;background:lime;opacity:0';
                    stage.append(tab);
                    document.body.append(stage);
                    const pixels = [];
                    try {
                        for (const scale of [100, 125]) {
                            store.state.settings.uiScale = scale;
                            for (let attempt = 0; attempt < 10; attempt++) {
                                // Prewarmed neighbors keep their layout with opacity zero.
                                tab.style.opacity = '0';
                                await new Promise(resolve => setTimeout(resolve, 100));
                                tab.style.opacity = '1';
                                // Opening the organizer can request a thumbnail immediately
                                // after the swipe makes the target page visible.
                                const options = {width:320, height:180, top:0.1, cropHeight:0.3};
                                // PixelCopy can time out on a starved emulator. That says nothing
                                // about which frame a capture shows, which the pixels below check.
                                const {dataUrl} = await Capacitor.Plugins.Screenshot.take(options)
                                    .catch(() => Capacitor.Plugins.Screenshot.take(options));
                                const image = new Image();
                                image.src = dataUrl;
                                await image.decode();
                                const canvas = document.createElement('canvas');
                                canvas.width = 320;
                                canvas.height = 180;
                                const context = canvas.getContext('2d');
                                context.drawImage(image, 0, 0);
                                pixels.push(context.getImageData(160, 90, 1, 1).data[1]);
                            }
                        }
                        window.__tabPreviewPixels = {green:pixels};
                    } catch (error) {
                        window.__tabPreviewPixels = {error:String(error)};
                    } finally {
                        stage.remove();
                        store.state.settings.uiScale = originalScale;
                    }
                })();
                """);
            // Twenty captures, each of which may retry once.
            awaitCondition(webView, "window.__tabPreviewPixels !== null", 90000);
            JSONObject result = new JSONObject((String) new JSONTokener(evaluate(webView,
                "JSON.stringify(window.__tabPreviewPixels)")).nextValue());
            assertTrue("Thumbnail succeeds: " + result, !result.has("error"));
            assertEquals(20, result.getJSONArray("green").length());
            for (int index = 0; index < 20; index++) {
                assertTrue("Capture " + index + " shows the presented green tab, not its previous black frame: " + result,
                    result.getJSONArray("green").getInt(index) > 220);
            }
        }
    }

    @Test
    public void thumbnailIsCroppedAndEncodedAtBoundedDimensions() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<WebView> view = new AtomicReference<>();
            scenario.onActivity(activity -> view.set(activity.getBridge().getWebView()));
            WebView webView = view.get();
            awaitCondition(webView, "!!document.querySelector('.app')");
            evaluate(webView, """
                (() => {
                    const marker = document.createElement('div');
                    marker.style.cssText = 'position:fixed;inset:0;background:linear-gradient(to bottom,red 50%,blue 50%);z-index:2147483647';
                    document.body.append(marker);
                })();
                """);
            CountDownLatch rendered = new CountDownLatch(1);
            scenario.onActivity(activity -> webView.postVisualStateCallback(3, new WebView.VisualStateCallback() {
                @Override public void onComplete(long requestId) {
                    webView.postOnAnimation(() -> webView.postOnAnimation(rendered::countDown));
                }
            }));
            assertTrue(rendered.await(10, TimeUnit.SECONDS));
            evaluate(webView, """
                window.__thumbnail = null;
                const options = {width:320, height:180, top:0.55, cropHeight:0.4};
                // A starved emulator can miss the capture's frame deadline. That says
                // nothing about the crop and encoding, which the checks below cover.
                const take = attempt => Capacitor.Plugins.Screenshot.take(options)
                    .catch(error => attempt < 2 ? take(attempt + 1) : Promise.reject(error));
                take(0).then(
                    result => { window.__thumbnail = result; },
                    error => { window.__thumbnail = {error:String(error)}; }
                );
                """);
            awaitCondition(webView, "window.__thumbnail !== null");
            JSONObject result = new JSONObject((String) new JSONTokener(evaluate(webView,
                "JSON.stringify(window.__thumbnail)")).nextValue());
            assertTrue("Thumbnail succeeds: " + result, !result.has("error"));
            assertTrue("No temporary screenshot file", !result.has("uri"));
            String data = result.getString("dataUrl");
            byte[] bytes = android.util.Base64.decode(data.substring(data.indexOf(',') + 1), android.util.Base64.DEFAULT);
            Bitmap bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
            assertNotNull(bitmap);
            try {
                assertEquals(320, bitmap.getWidth());
                assertEquals(180, bitmap.getHeight());
                int color = bitmap.getPixel(160, 90);
                assertTrue("The crop contains the lower blue half", Color.blue(color) > 220 && Color.red(color) < 40);
                assertEquals(320 * 180 * 4, bitmap.getAllocationByteCount());
            } finally { bitmap.recycle(); }
        }
    }

    @Test
    public void populatedFeedControlsKeepTheirRenderedProportions() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<WebView> view = new AtomicReference<>();
            scenario.onActivity(activity -> view.set(activity.getBridge().getWebView()));
            WebView webView = view.get();
            awaitCondition(webView, "!!document.querySelector('.app')");
            seedSubscriptionFeed(webView);
            try {
                awaitCondition(webView, "!!document.querySelector('[data-subscription-feed-tab=\"all\"]')");
                evaluate(webView, "document.querySelector('[data-subscription-feed-tab=\"all\"]').click()");
                awaitCondition(webView, "!!document.querySelector('.newFeedTab') && document.querySelectorAll('.ft-list-video').length > 0");
                // A fresh WebView profile can show the first-run tutorial over the feed.
                TutorialTestHelper.dismissIfPending(webView);
                evaluate(webView, """
                    (() => {
                        const marker = document.createElement('span');
                        marker.style.cssText = 'display:block;width:20px;height:20px;flex:none;background:#ff00ff';
                        document.querySelector('.newFeedTab').append(marker);
                    })()
                    """);
                CountDownLatch rendered = new CountDownLatch(1);
                scenario.onActivity(activity -> webView.postVisualStateCallback(1, new WebView.VisualStateCallback() {
                    @Override public void onComplete(long requestId) {
                        webView.postOnAnimation(() -> webView.postOnAnimation(rendered::countDown));
                    }
                }));
                assertTrue("The populated feed has rendered", rendered.await(10, TimeUnit.SECONDS));

                evaluate(webView, """
                    window.__screenshotTest = null;
                    Capacitor.Plugins.Screenshot.take().then(
                        result => { window.__screenshotTest = result; },
                        error => { window.__screenshotTest = { error: String(error) }; }
                    );
                    """);
                awaitCondition(webView, "window.__screenshotTest !== null");
                JSONObject result = new JSONObject((String) new JSONTokener(
                    evaluate(webView, "JSON.stringify(window.__screenshotTest)")).nextValue());
                assertTrue("The screenshot plugin succeeds: " + result, !result.has("error"));
                File screenshot = new File(result.getString("uri"));
                Bitmap bitmap = null;
                try {
                    BitmapFactory.Options options = new BitmapFactory.Options();
                    bitmap = BitmapFactory.decodeFile(screenshot.getAbsolutePath(), options);
                    assertNotNull("The plugin returns a readable image", bitmap);
                    assertEquals("The screenshot is a JPEG", "image/jpeg", options.outMimeType);
                    assertEquals(webView.getWidth(), bitmap.getWidth());
                    assertEquals(webView.getHeight(), bitmap.getHeight());
                    int left = bitmap.getWidth(), top = bitmap.getHeight(), right = -1, bottom = -1;
                    int[] pixels = new int[bitmap.getWidth() * bitmap.getHeight()];
                    bitmap.getPixels(pixels, 0, bitmap.getWidth(), 0, 0, bitmap.getWidth(), bitmap.getHeight());
                    for (int index = 0; index < pixels.length; index++) {
                        int color = pixels[index];
                        if (android.graphics.Color.red(color) > 220 && android.graphics.Color.green(color) < 50 &&
                            android.graphics.Color.blue(color) > 220) {
                            int x = index % bitmap.getWidth(), y = index / bitmap.getWidth();
                            left = Math.min(left, x);
                            right = Math.max(right, x);
                            top = Math.min(top, y);
                            bottom = Math.max(bottom, y);
                        }
                    }
                    assertTrue("The marker is visible in the capture", right > left && bottom > top);
                    assertEquals("A square inside a feed tab must remain square in the screenshot",
                        right - left, bottom - top, 2);
                } finally {
                    if (bitmap != null) bitmap.recycle();
                    assertTrue("The temporary screenshot can be deleted", screenshot.delete());
                }
            } finally {
                removeSubscriptionFeedSeed(webView);
            }
        }
    }

    private static final String SEED_CHANNEL_ID = "UCaaaaaaaaaaaaaaaaaaaaaa";

    /**
     * Subscribes to a channel with a long feed and opens the subscriptions page.
     * The profile and feed are saved, not only set in the store: on Android the
     * app reloads the feed cache from the database after startup and whenever
     * it becomes visible, which drops channels that only exist in memory.
     */
    private static void seedSubscriptionFeed(WebView webView) throws Exception {
        awaitCondition(webView, "document.querySelector('#app').__vue_app__.config.globalProperties.$store.getters.getSubscriptionCacheReady");
        evaluate(webView, """
            window.__feedSeeded = false;
            (async () => {
                const app = document.querySelector('#app').__vue_app__.config.globalProperties;
                const store = app.$store;
                const channelId = '%s';
                store.commit('setFetchSubscriptionsAutomatically', false);
                store.commit('setShowNewSubscriptionFeed', true);
                store.commit('setNewSubscriptionFeedView', 'tabbed');
                const stored = store.getters.profileById('allChannels');
                window.__feedSeedProfile = stored ? JSON.parse(JSON.stringify(stored)) : null;
                const profile = {
                    ...(window.__feedSeedProfile ?? { _id: 'allChannels', name: 'All Channels' }),
                    subscriptions: [{ id: channelId, name: 'Test channel', thumbnail: '' }]
                };
                store.commit('setProfileList', [profile]);
                await store.dispatch('updateProfile', profile);
                await store.dispatch('updateSubscriptionVideosCacheByChannel', {
                    channelId,
                    videos: Array.from({ length: 50 }, (_, index) => ({
                        videoId: 'video' + String(index).padStart(6, '0'),
                        title: 'Preview test ' + index, author: 'Test channel', authorId: channelId,
                        published: Date.now() - index * 3600000, viewCount: 1000,
                        lengthSeconds: 120, liveNow: false, isUpcoming: false,
                        type: 'video', isNewInSubscriptionFeed: true
                    }))
                });
                localStorage.setItem('Subscriptions/currentTab', 'new');
                await app.$router.push('/subscriptions');
                window.__feedSeeded = true;
            })();
            """.replace("%s", SEED_CHANNEL_ID));
        awaitCondition(webView, "window.__feedSeeded");
    }

    /** Restores the saved profile and removes the seeded feed for the tests that follow. */
    private static void removeSubscriptionFeedSeed(WebView webView) throws Exception {
        evaluate(webView, """
            window.__feedSeedRemoved = false;
            (async () => {
                const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store;
                if (window.__feedSeedProfile) await store.dispatch('updateProfile', window.__feedSeedProfile);
                await store.dispatch('clearSubscriptionsCacheForManyChannels', ['%s']);
                window.__feedSeedRemoved = true;
            })();
            """.replace("%s", SEED_CHANNEL_ID));
        awaitCondition(webView, "window.__feedSeedRemoved");
    }

    private static void assertFeedLayoutChange(WebView webView, String change) throws Exception {
        evaluate(webView, "window.scrollTo(0, document.documentElement.scrollHeight)");
        evaluate(webView, change + "; window.__layoutReady = false; requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => { window.__layoutReady = true; })))");
        awaitCondition(webView, "window.__layoutReady");
        evaluate(webView, """
            window.__cachedShellHeight = document.querySelector('.autoGrid').firstElementChild.getBoundingClientRect().height;
            window.__cachedGridHeight = document.querySelector('.autoGrid').getBoundingClientRect().height;
            window.scrollTo(0, 0);
            """);
        awaitCondition(webView, "!!document.querySelector('.autoGrid').firstElementChild.querySelector('.ft-list-video')");
        awaitCondition(webView, "Math.abs(document.querySelector('.autoGrid').firstElementChild.getBoundingClientRect().height - window.__cachedShellHeight) <= 1");
        evaluate(webView, "window.scrollTo(0, document.documentElement.scrollHeight)");
        awaitCondition(webView, "!!document.querySelector('.autoGrid').lastElementChild.querySelector('.ft-list-video')");
        awaitCondition(webView, "Math.abs(document.querySelector('.autoGrid').getBoundingClientRect().height - window.__cachedGridHeight) <= 1");
        awaitCondition(webView, "document.querySelector('.autoGrid').lastElementChild.getBoundingClientRect().top < window.innerHeight");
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
        awaitCondition(view, script, 15000);
    }

    private static void awaitCondition(WebView view, String script, long timeoutMs) throws Exception {
        long deadline = android.os.SystemClock.uptimeMillis() + timeoutMs;
        while (android.os.SystemClock.uptimeMillis() < deadline) {
            if ("true".equals(evaluate(view, script))) return;
            Thread.sleep(100);
        }
        assertEquals(script, "true", evaluate(view, script));
    }
}
