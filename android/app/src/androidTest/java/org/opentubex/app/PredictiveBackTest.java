package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeTrue;
import static org.opentubex.app.WebViewTestHelper.dismissTutorial;
import static org.opentubex.app.WebViewTestHelper.evaluate;
import static org.opentubex.app.WebViewTestHelper.webView;
import static org.opentubex.app.WebViewTestHelper.goOffline;
import static org.opentubex.app.WebViewTestHelper.loadTestVideo;

import android.os.Build;
import android.content.pm.ActivityInfo;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.webkit.WebView;

import androidx.activity.BackEventCompat;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;


import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class PredictiveBackTest {
    private static final String STORE = "document.querySelector('#app').__vue_app__.config.globalProperties.$store";
    @Before
    public void grantNotifications() {
        // Opening Subscriptions refreshes the feed, which asks for notification
        // permission. Its dialog would cover the app and take the edge swipes.
        WebViewTestHelper.grantNotifications();
    }

    @Test
    public void settingsBackDismissalNeverReappears() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebView view = ready(scenario);
            evaluate(view, """
                (() => {
                    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store;
                    store.dispatch('updateReducedMotion', 'off');
                    window.__dismissHistory = store.getters.getActiveTab.historyIndex;
                })()
                """);
            for (int scale : new int[] { 85, 100 }) {
                evaluate(view, STORE + ".commit('setUiScale', " + scale + ")");
                for (String layout : new String[] { "phone", "tablet" }) {
                    evaluate(view, STORE + ".commit('setCapacitorLayoutMode', '" + layout + "')");
                    for (boolean predictive : new boolean[] { false, true }) {
                        if (predictive && Build.VERSION.SDK_INT < 34) continue;
                        evaluate(view, STORE + ".dispatch('showSettingsWindow')");
                        await(view, "!!document.querySelector('.settingsWindow')");
                        evaluate(view, "document.querySelector('.settingsBackButton')?.click()");
                        await(view, "!document.querySelector('.settingsWindow[data-android-back-nested]')");
                        Thread.sleep(300);
                        if (predictive) {
                            start(BackEventCompat.EDGE_LEFT);
                            progress(0.65f, BackEventCompat.EDGE_LEFT);
                            await(view, "document.querySelector('.settingsWindow').getAnimations().some(a => a.playState === 'paused')");
                        }
                        evaluate(view, """
                            (() => {
                                const element = document.querySelector('.settingsWindow');
                                window.__dismissOpacities = [Number(getComputedStyle(element).opacity)];
                                const sample = () => {
                                    if (!element.isConnected) return;
                                    window.__dismissOpacities.push(Number(getComputedStyle(element).opacity));
                                    requestAnimationFrame(sample);
                                };
                                requestAnimationFrame(sample);
                            })()
                            """);
                        onMain(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
                        await(view, "!document.querySelector('.settingsWindow')");
                        assertEquals("Settings must fade out without reappearing: " + layout + ", scale " + scale +
                            ", predictive " + predictive + ", samples " + evaluate(view, "JSON.stringify(window.__dismissOpacities)"),
                            "true", evaluate(view, "window.__dismissOpacities.every((opacity, i, values) => !i || opacity <= values[i - 1] + 0.03)"));
                        assertEquals("Dismissal preserves page history", "true", evaluate(view,
                            STORE + ".getters.getActiveTab.historyIndex === window.__dismissHistory"));
                    }
                }
            }
        }
    }

    @Test
    public void utilityWindowsAndPromptsFollowBackWithoutChangingPageHistory() throws Exception {
        assumeTrue(Build.VERSION.SDK_INT >= 34);
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebView view = ready(scenario);
            evaluate(view, """
                (() => {
                    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store;
                    store.commit('setUiScale', 85);
                    store.dispatch('updateReducedMotion', 'off');
                    window.__modalEntry = store.getters.getActiveTab.historyIndex;
                })()
                """);
            for (String layout : new String[] { "phone", "tablet" }) {
                evaluate(view, STORE + ".commit('setCapacitorLayoutMode', '" + layout + "')");
                for (String utility : new String[] { "null", "'about'", "'downloads'" }) {
                    evaluate(view, STORE + ".dispatch('showSettingsWindow', " + utility + ")");
                    await(view, "!!document.querySelector('.settingsWindow')");
                    evaluate(view, "document.querySelector('.settingsBackButton')?.click()");
                    await(view, "!document.querySelector('.settingsWindow[data-android-back-nested]')");
                    Thread.sleep(300);
                    verifyDialogGesture(view, ".settingsWindow", true);
                }
            }

            // A phone category returns to the settings menu, preserving its window.
            evaluate(view, STORE + ".commit('setCapacitorLayoutMode', 'phone');" + STORE + ".dispatch('showSettingsWindow')");
            await(view, "!!document.querySelector('.settingsWindow')");
            evaluate(view, "document.querySelector('.settingsBackButton')?.click()");
            await(view, "!document.querySelector('.settingsWindow[data-android-back-nested]')");
            evaluate(view, "document.querySelector('.settingsMenu [data-section=\"appearance\"]').click()");
            await(view, "!!document.querySelector('.settingsWindow[data-android-back-nested]')");
            Thread.sleep(300);
            // The category slides off the menu it returns to, like a page.
            start(BackEventCompat.EDGE_LEFT);
            progress(0.5f, BackEventCompat.EDGE_LEFT);
            await(view, "!!document.querySelector('.settingsMenu[data-settings-back-reveal]') && " +
                "document.querySelector('.settingsContentPane').getBoundingClientRect().left > 0");
            onMain(activity -> activity.getOnBackPressedDispatcher().dispatchOnBackCancelled());
            await(view, "!document.querySelector('[data-settings-back-reveal]')");
            verifyDialogGesture(view, ".settingsContentPane", false);
            await(view, "!document.querySelector('.settingsWindow[data-android-back-nested]') && " + STORE + ".getters.getSettingsWindowOpen");
            evaluate(view, "document.querySelector('.settingsMenu [data-section=\"appearance\"]').click()");
            await(view, "!!document.querySelector('.settingsWindow[data-android-back-nested]')");
            Thread.sleep(300);
            start(BackEventCompat.EDGE_LEFT);
            progress(0.5f, BackEventCompat.EDGE_LEFT);
            await(view, "document.querySelector('.settingsContentPane').getAnimations().some(a => a.playState === 'paused')");
            onMain(activity -> {
                activity.getOnBackPressedDispatcher().onBackPressed();
                activity.getOnBackPressedDispatcher().onBackPressed();
            });
            await(view, "!document.querySelector('.settingsWindow')");
            assertEquals("Two rapid Back presses return from the category then close Settings", "true",
                evaluate(view, STORE + ".getters.getActiveTab.historyIndex === window.__modalEntry"));
            evaluate(view, STORE + ".dispatch('hideSettingsWindow');" + STORE + ".commit('setConfirmCloseApp', true)");
            await(view, "!document.querySelector('.settingsWindow')");
            Thread.sleep(200);
            onMain(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
            await(view, "!!document.querySelector('.prompt')");
            Thread.sleep(300);
            verifyDialogGesture(view, ".prompt", true);

            evaluate(view, STORE + ".dispatch('updateReducedMotion', 'on');" + STORE + ".dispatch('showSettingsWindow', 'about')");
            await(view, "!!document.querySelector('.settingsWindow') && document.documentElement.dataset.reducedMotion === 'reduce'");
            start(BackEventCompat.EDGE_LEFT);
            progress(0.5f, BackEventCompat.EDGE_LEFT);
            assertEquals("Reduced motion uses ordinary modal Back", "false", evaluate(view,
                "document.querySelector('.settingsWindow').getAnimations().some(a => a.playState === 'paused')"));
            onMain(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
            await(view, "!" + STORE + ".getters.getSettingsWindowOpen");
        }
    }

    private static void verifyDialogGesture(WebView view, String selector, boolean closes) throws Exception {
        evaluate(view, "window.__modalElement = document.querySelector('" + selector + "');" +
            "window.__modalScrollTop = window.__modalElement.scrollTop");
        start(BackEventCompat.EDGE_LEFT);
        progress(0.6f, BackEventCompat.EDGE_LEFT);
        await(view, "window.__modalElement.getAnimations().some(a => a.playState === 'paused' && a.currentTime > 0)");
        assertEquals("Progress keeps the view open and page history unchanged", "true", evaluate(view,
            "window.__modalElement.isConnected && " + STORE + ".getters.getActiveTab.historyIndex === window.__modalEntry"));
        onMain(activity -> activity.getOnBackPressedDispatcher().dispatchOnBackCancelled());
        await(view, "window.__modalElement.getAnimations().length === 0");
        assertEquals("Cancel restores opacity and reading position", "true", evaluate(view,
            "window.__modalElement.isConnected && Number(getComputedStyle(window.__modalElement).opacity) === 1 && " +
            "window.__modalElement.scrollTop === window.__modalScrollTop"));
        // Move all the way back to the edge before lifting the finger.
        start(BackEventCompat.EDGE_LEFT);
        progress(0.6f, BackEventCompat.EDGE_LEFT);
        await(view, "window.__modalElement.getAnimations().some(a => a.playState === 'paused' && a.currentTime > 0)");
        // Views that slide follow the finger, so it returns to the edge as well.
        onMain(activity -> activity.getOnBackPressedDispatcher().dispatchOnBackProgressed(
            new BackEventCompat(0, 400, 0f, BackEventCompat.EDGE_LEFT)));
        await(view, "window.__modalElement.getAnimations().some(a => a.playState === 'paused' && a.currentTime === 0)");
        evaluate(view, """
            (() => {
                const element = window.__modalElement;
                window.__cancelFlickered = false;
                window.__cancelSampling = true;
                const sample = () => {
                    if (!window.__cancelSampling) return;
                    if (Number(getComputedStyle(element).opacity) < 0.97) window.__cancelFlickered = true;
                    requestAnimationFrame(sample);
                };
                requestAnimationFrame(sample);
            })()
            """);
        onMain(activity -> activity.getOnBackPressedDispatcher().dispatchOnBackCancelled());
        await(view, "window.__modalElement.getAnimations().length === 0");
        evaluate(view, "window.__cancelSampling = false");
        assertEquals("Cancel at the starting edge must not replay the preview", "false", evaluate(view, "window.__cancelFlickered"));
        Thread.sleep(100);
        start(BackEventCompat.EDGE_RIGHT);
        progress(0.65f, BackEventCompat.EDGE_RIGHT);
        await(view, "window.__modalElement.getAnimations().some(a => a.playState === 'paused')");
        if (closes) evaluate(view, """
            (() => {
                const element = window.__modalElement;
                let previousOpacity = Number(getComputedStyle(element).opacity);
                window.__modalFlickered = false;
                const sample = () => {
                    if (!element.isConnected) return;
                    const opacity = Number(getComputedStyle(element).opacity);
                    if (opacity > previousOpacity + 0.03) window.__modalFlickered = true;
                    previousOpacity = opacity;
                    requestAnimationFrame(sample);
                };
                requestAnimationFrame(sample);
            })()
            """);
        onMain(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
        if (closes) await(view, "!window.__modalElement.isConnected");
        else await(view, "!window.__modalElement.getAnimations().some(a => a.playState === 'paused')");
        if (closes) assertEquals("A dismissed modal must never become visible again before removal", "false",
            evaluate(view, "window.__modalFlickered"));
        assertEquals("Commit never navigates the page behind the dialog", "true", evaluate(view,
            STORE + ".getters.getActiveTab.historyIndex === window.__modalEntry"));
    }

    @Test
    public void playerFollowsProgressCancelsAndDocksWithoutReloadingPlayback() throws Exception {
        assumeTrue(Build.VERSION.SDK_INT >= 34);
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebView view = ready(scenario);
            goOffline(view);
            evaluate(view, """
                (() => {
                    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store;
                    const values = { KeepPlayingOnNavigation: true, VideoPlaybackEngine: 'built-in',
                        AutoplayVideos: false, UseSponsorBlock: false, UseReturnYouTubeDislikes: false,
                        UiScale: 85, CapacitorLayoutMode: 'phone', ReducedMotion: 'off',
                        ScrollMiniPlayerEnabled: true, EnterFullscreenOnDisplayRotate: false };
                    for (const [key, value] of Object.entries(values)) store.commit('set' + key, value);
                    store.dispatch('updateReducedMotion', 'off');
                    window.__backRouter.push('/watch/jNQXAC9IVRw');
                })()
                """);
            loadTestVideo(view, "Predictive back test", 60);
            evaluate(view, "window.__backVideo = document.querySelector('.ftVideoPlayer video');" +
                "window.__backVideo.loop = true; window.__backVideo.play()");
            await(view, "!window.__backVideo.paused && testWatch().$refs.player.hasLoaded");
            await(view, "!document.querySelector('[data-mobile-mini-morph], [data-inline-mini-drag]')");
            Thread.sleep(200);
            evaluate(view, "window.__backEntry = " + STORE + ".getters.getActiveTab.historyIndex;" +
                "window.__backTop = document.querySelector('.ftVideoPlayer').getBoundingClientRect().top");
            start(BackEventCompat.EDGE_LEFT);
            progress(0.5f, BackEventCompat.EDGE_LEFT);
            await(view, "document.querySelector('.ftVideoPlayer').hasAttribute('data-mobile-mini-morph') && " +
                "document.querySelector('.ftVideoPlayer').getBoundingClientRect().top > window.__backTop + 40");
            assertEquals("Holding the gesture must not navigate", "true",
                evaluate(view, STORE + ".getters.getActiveTab.historyIndex === window.__backEntry"));
            progress(0.15f, BackEventCompat.EDGE_LEFT);
            onMain(activity -> activity.getOnBackPressedDispatcher().dispatchOnBackCancelled());
            await(view, "!document.querySelector('[data-inline-mini-drag]')");
            assertEquals("Cancellation restores the inline player and history", "true", evaluate(view,
                STORE + ".getters.getActiveTab.historyIndex === window.__backEntry && !window.__backVideo.paused && " +
                "Math.abs(document.querySelector('.ftVideoPlayer').getBoundingClientRect().top - window.__backTop) < 1"));

            // Higher progress, the other edge, and tablet layout share the same dock.
            evaluate(view, STORE + ".commit('setCapacitorLayoutMode', 'tablet')");
            start(BackEventCompat.EDGE_RIGHT);
            progress(0.75f, BackEventCompat.EDGE_RIGHT);
            await(view, "!!document.querySelector('[data-mobile-mini-morph]')");
            onMain(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
            await(view, "!!document.querySelector('.mobileMiniBar') && !document.querySelector('[data-inline-mini-drag]')");
            assertEquals("Commit navigates exactly once and retains the playing video", "true", evaluate(view,
                STORE + ".getters.getActiveTab.historyIndex === window.__backEntry - 1 && " +
                "document.querySelector('.mobileMiniBar video') === window.__backVideo && !window.__backVideo.paused"));

            evaluate(view, "document.querySelector('.mobileMiniBarReturn').click()");
            await(view, "!!testWatch()?.$refs.player && !document.querySelector('.mobileMiniBar, [data-inline-mini-drag]')");
            evaluate(view, STORE + ".commit('setCapacitorLayoutMode', 'phone')");
            await(view, "testWatch().phonePanelsEnabled");
            verifyBottomSheets(view);

            for (boolean loading : new boolean[] { false, true }) {
                evaluate(view, "window.__backVideo.pause(); window.__backSource = window.__backVideo.currentSrc");
                if (loading) {
                    evaluate(view, "window.__backVideo.poster = 'data:image/svg+xml,<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"320\" height=\"180\"><rect width=\"320\" height=\"180\" fill=\"navy\"/></svg>';" +
                        "window.__backVideo.removeAttribute('src'); window.__backVideo.load()");
                    await(view, "window.__backVideo.readyState === 0");
                }
                Thread.sleep(200);
                evaluate(view, "window.__backEntry = " + STORE + ".getters.getActiveTab.historyIndex");
                start(BackEventCompat.EDGE_LEFT);
                progress(0.5f, BackEventCompat.EDGE_LEFT);
                await(view, "!!document.querySelector('[data-mobile-mini-morph]')");
                onMain(activity -> activity.getOnBackPressedDispatcher().dispatchOnBackCancelled());
                await(view, "!document.querySelector('[data-inline-mini-drag]')");
                assertEquals("Cancel preserves paused/loading state", "true", evaluate(view,
                    "window.__backVideo.paused && " + STORE + ".getters.getActiveTab.historyIndex === window.__backEntry"));
                start(BackEventCompat.EDGE_RIGHT);
                progress(0.65f, BackEventCompat.EDGE_RIGHT);
                await(view, "!!document.querySelector('[data-mobile-mini-morph]')");
                onMain(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
                await(view, "!!document.querySelector('.mobileMiniBar') && !document.querySelector('[data-inline-mini-drag]')");
                assertEquals("Commit retains the same paused/loading video", "true", evaluate(view,
                    "document.querySelector('.mobileMiniBar video') === window.__backVideo && window.__backVideo.paused && " +
                    STORE + ".getters.getActiveTab.historyIndex === window.__backEntry - 1"));
                if (loading) assertEquals("The poster remains available", "true", evaluate(view,
                    "window.__backVideo.readyState === 0 && window.__backVideo.poster.startsWith('data:image/')"));
                evaluate(view, "document.querySelector('.mobileMiniBarReturn').click()");
                await(view, "!document.querySelector('.mobileMiniBar, [data-inline-mini-drag]')");
                if (loading) evaluate(view, "window.__backVideo.src = window.__backSource");
            }
            await(view, "window.__backVideo.readyState >= 2");
            evaluate(view, "window.__backVideo.play()");
            await(view, "!window.__backVideo.paused");
            evaluate(view, STORE + ".dispatch('updateReducedMotion', 'on')");
            await(view, "document.documentElement.dataset.reducedMotion === 'reduce'");
            start(BackEventCompat.EDGE_LEFT);
            progress(0.5f, BackEventCompat.EDGE_LEFT);
            assertEquals("Reduced motion does not morph the player", "false",
                evaluate(view, "!!document.querySelector('[data-mobile-mini-morph]')"));
            onMain(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
            await(view, "!!document.querySelector('.mobileMiniBar')");
            assertEquals("Reduced motion keeps the normal Back action", "false", evaluate(view, "window.__backVideo.paused"));
            evaluate(view, "window.__backVideo.pause()");
        }
    }

    private static void verifyBottomSheets(WebView view) throws Exception {
        for (String panel : new String[] { "comments", "description", "chapters" }) {
            evaluate(view, "testWatch().openPhonePanel('" + panel + "')");
            await(view, "!!document.querySelector('.dockedSheet[open]')");
            // Record the resting position only after opening and content layout settle.
            await(view, "(() => { const sheet = document.querySelector('.dockedSheet[open]');" +
                "const top = sheet.getBoundingClientRect().top; const settled = window.__backSettlingTop === top;" +
                "window.__backSettlingTop = top; return settled && sheet.getAnimations().length === 0; })()");
            evaluate(view, "delete window.__backSettlingTop;" +
                "window.__backSheet = document.querySelector('.dockedSheet[open]');" +
                "window.__backSheetTop = window.__backSheet.getBoundingClientRect().top;" +
                "window.__backEntry = " + STORE + ".getters.getActiveTab.historyIndex;" +
                "window.__backScroll = window.__backSheet.querySelector('[data-overlayscrollbars-viewport]');" +
                "if (window.__backScroll) window.__backScroll.scrollTop = 120;" +
                "window.__backScrollTop = window.__backScroll?.scrollTop");
            start(BackEventCompat.EDGE_LEFT);
            progress(0.5f, BackEventCompat.EDGE_LEFT);
            await(view, "window.__backSheet.getAnimations().some(a => a.playState === 'paused') && " +
                "window.__backSheet.getBoundingClientRect().top > window.__backSheetTop + 40");
            assertEquals("Sheet takes priority over player navigation", "true", evaluate(view,
                STORE + ".getters.getActiveTab.historyIndex === window.__backEntry && !document.querySelector('[data-inline-mini-drag]')"));
            onMain(activity -> activity.getOnBackPressedDispatcher().dispatchOnBackCancelled());
            await(view, "window.__backSheet.getAnimations().length === 0");
            assertEquals("Cancel restores sheet and reading position", "true", evaluate(view,
                "window.__backSheet.open && Math.abs(window.__backSheet.getBoundingClientRect().top - window.__backSheetTop) < 1 && " +
                "window.__backScroll?.scrollTop === window.__backScrollTop"));
            start(BackEventCompat.EDGE_RIGHT);
            progress(0.65f, BackEventCompat.EDGE_RIGHT);
            await(view, "window.__backSheet.getAnimations().some(a => a.playState === 'paused')");
            onMain(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
            await(view, "!document.querySelector('.dockedSheet[open]') && testWatch().mobilePanel === null");
            assertEquals("Commit dismisses only the sheet", "true", evaluate(view,
                STORE + ".getters.getActiveTab.historyIndex === window.__backEntry && !window.__backVideo.paused"));
        }
    }

    @Test
    public void drawerCancelsAndOrdinaryBackDismissesLayersBeforeHistory() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebView view = ready(scenario);
            prepareDrawer(scenario, view);
            evaluate(view, STORE + ".commit('setConfirmCloseApp', false);" + STORE + ".commit('toggleSideNav')");
            await(view, "document.querySelector('.app').classList.contains('isSideNavOpen')");
            // Wait for the renderer to publish its ahead-of-time interception state.
            Thread.sleep(200);
            if (Build.VERSION.SDK_INT >= 34) {
                start(BackEventCompat.EDGE_LEFT);
                progress(0.5f, BackEventCompat.EDGE_LEFT);
                await(view, "document.querySelector('.sideNav').getAnimations().some(a => a.playState === 'paused')");
                onMain(activity -> activity.getOnBackPressedDispatcher().dispatchOnBackCancelled());
                await(view, "document.querySelector('.sideNav').getAnimations().length === 0");
                assertEquals("Cancel keeps the drawer open", "true", evaluate(view, STORE + ".getters.getIsSideNavOpen"));
                for (String locale : new String[] { "en-US", "ar" }) {
                    evaluate(view, STORE + ".dispatch('updateCurrentLocale', '" + locale + "')");
                    await(view, "document.documentElement.lang === '" + locale + "'");
                    Thread.sleep(200);
                    evaluate(view, "window.__drawerOpenLeft = document.querySelector('.sideNav').getBoundingClientRect().left");
                    start(BackEventCompat.EDGE_RIGHT);
                    progress(0.65f, BackEventCompat.EDGE_RIGHT);
                    await(view, "document.querySelector('.sideNav').getAnimations().some(a => a.playState === 'paused' && a.currentTime > 0)");
                    evaluate(view, """
                        (() => {
                            const drawer = document.querySelector('.sideNav');
                            const distance = () => Math.abs(drawer.getBoundingClientRect().left - window.__drawerOpenLeft);
                            let previousDistance = distance();
                            window.__drawerCommitFlickered = false;
                            window.__drawerCommitFrames = [];
                            window.__drawerCommitSampling = true;
                            const sample = () => {
                                if (!window.__drawerCommitSampling) return;
                                const currentDistance = distance();
                                window.__drawerCommitFrames.push(currentDistance);
                                if (currentDistance < previousDistance - 0.5) window.__drawerCommitFlickered = true;
                                previousDistance = currentDistance;
                                requestAnimationFrame(sample);
                            };
                            requestAnimationFrame(sample);
                        })()
                        """);
                    onMain(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
                    await(view, "!" + STORE + ".getters.getIsSideNavOpen && document.querySelector('.sideNav').getAnimations().length === 0");
                    evaluate(view, "window.__drawerCommitSampling = false");
                    assertEquals("Committed drawer must never move back on screen: " + evaluate(view, "window.__drawerCommitFrames"),
                        "false", evaluate(view, "window.__drawerCommitFlickered"));
                    evaluate(view, STORE + ".commit('toggleSideNav')");
                    await(view, STORE + ".getters.getIsSideNavOpen");
                    Thread.sleep(200);
                }
            }
            onMain(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
            await(view, "!" + STORE + ".getters.getIsSideNavOpen");
            evaluate(view, STORE + ".dispatch('showSettingsWindow')");
            await(view, "!!document.querySelector('.settingsWindow')");
            Thread.sleep(200);
            onMain(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
            await(view, "!document.querySelector('.settingsWindow')");
        }
    }

    @Test
    public void pageBackRevealsTheKeptPageAndReturnsToItWithoutReloading() throws Exception {
        assumeTrue(Build.VERSION.SDK_INT >= 34);
        String tab = ".tabContent[data-tab-id=\"' + " + STORE + ".getters.getPresentedTabId + '\"]";
        String kept = "document.querySelector('" + tab + " > .retainedPage')";
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebView view = ready(scenario);
            evaluate(view, STORE + ".dispatch('updateReducedMotion', 'off')");
            // Leave the page scrolled, so Back has to show and restore its own offset.
            // The page may still replace the landing page and restores its own
            // offset once it loads, so lengthen and scroll it until that stays.
            await(view, "document.querySelector('" + tab + " > .routerView').style.minHeight = '5000px'," +
                "scrollTo(0, 800), Math.round(scrollY) === 800");
            evaluate(view, "scrollTo(0, 800); window.__backRouter.push('/history')");
            await(view, STORE + ".getters.getActiveTab.route.path === '/history' && !!" + kept);
            evaluate(view, "window.__keptPage = " + kept);
            Thread.sleep(200);

            slide(view, 0f, BackEventCompat.EDGE_RIGHT);
            slide(view, 0.5f, BackEventCompat.EDGE_RIGHT);
            await(view, "getComputedStyle(window.__keptPage).contentVisibility === 'visible' && " +
                "document.querySelector('" + tab + " > .routerView:not(.retainedPage)').getAnimations().some(a => a.playState === 'paused' && a.currentTime > 0)");
            onMain(activity -> activity.getOnBackPressedDispatcher().dispatchOnBackCancelled());
            await(view, "getComputedStyle(window.__keptPage).contentVisibility === 'hidden' && " +
                "document.querySelector('" + tab + " > .routerView:not(.retainedPage)').getAnimations().length === 0");
            assertEquals("Cancel stays on the page", "\"/history\"", evaluate(view, STORE + ".getters.getActiveTab.route.path"));

            slide(view, 0f, BackEventCompat.EDGE_LEFT);
            slide(view, 0.6f, BackEventCompat.EDGE_LEFT);
            await(view, "getComputedStyle(window.__keptPage).contentVisibility === 'visible'");
            evaluate(view, """
                (() => {
                    // Back must leave the revealed page where the gesture showed it.
                    // Sample after each frame's callbacks, where navigation restores scroll before painting.
                    const tops = window.__keptPageTops = [window.__keptPage.getBoundingClientRect().top];
                    const sample = () => setTimeout(() => {
                        if (!window.__keptPage.isConnected) return;
                        tops.push(window.__keptPage.getBoundingClientRect().top);
                        if (tops.length < 60) requestAnimationFrame(sample);
                    });
                    requestAnimationFrame(sample);
                })()
                """);
            onMain(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
            await(view, STORE + ".getters.getActiveTab.route.path === '/subscriptions' && !window.__keptPage.classList.contains('retainedPage')");
            assertEquals("Back shows the kept page instead of mounting a new one", "true", evaluate(view,
                "window.__keptPage.isConnected && document.querySelectorAll('" + tab + " > .routerView').length === 1"));
            // Back restores the kept page's own scroll position.
            await(view, "Math.round(scrollY) === 800");
            Thread.sleep(500);
            assertEquals("The kept page must not move when Back commits: " + evaluate(view, "JSON.stringify(window.__keptPageTops)"),
                "true", evaluate(view, "Math.max(...window.__keptPageTops) - Math.min(...window.__keptPageTops) < 1"));
        }
    }

    @Test
    public void backToAKeptSearchPageRestoresItsFilters() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebView view = ready(scenario);
            String type = STORE + ".getters.getSearchSettings(" + STORE + ".getters.getPresentedTabId).type";
            evaluate(view, "window.__backRouter.push('/search/piano?type=video')");
            await(view, type + " === 'video'");
            evaluate(view, "window.__backRouter.push('/search/piano?type=channel')");
            await(view, type + " === 'channel' && !!document.querySelector('.tabContent:not([inert]) > .retainedPage')");
            onMain(activity -> activity.getOnBackPressedDispatcher().onBackPressed());
            await(view, "location.hash.includes('type=video')");
            // Filters closing the panel would apply must match the kept search Back shows.
            await(view, type + " === 'video'");
        }
    }

    @Test
    public void systemEdgeSwipeDrivesTheDrawerAndRootReleasesBackToAndroid() throws Exception {
        assumeTrue(Build.VERSION.SDK_INT >= 34);
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebView view = ready(scenario);
            prepareDrawer(scenario, view);
            evaluate(view, STORE + ".commit('setConfirmCloseApp', false);" + STORE + ".commit('toggleSideNav')");
            try {
                await(view, STORE + ".getters.getIsSideNavOpen");
                // An IME consumes the system gesture before the app, and the
                // navigation bar must finish rotating before edge injection.
                evaluate(view, "document.activeElement?.blur()");
                scenario.onActivity(activity -> {
                    android.view.inputmethod.InputMethodManager keyboard =
                        (android.view.inputmethod.InputMethodManager) activity.getSystemService(android.content.Context.INPUT_METHOD_SERVICE);
                    keyboard.hideSoftInputFromWindow(activity.getWindow().getDecorView().getWindowToken(), 0);
                });
                Thread.sleep(1000);
                int[] screen = new int[2];
                scenario.onActivity(activity -> {
                    android.graphics.Point size = new android.graphics.Point();
                    activity.getWindowManager().getDefaultDisplay().getRealSize(size);
                    screen[0] = size.x;
                    screen[1] = size.y;
                });
                int height = screen[1];
                assertTrue("Landscape physical display", screen[0] > screen[1]);
                long downTime = SystemClock.uptimeMillis();
                touch(downTime, downTime, MotionEvent.ACTION_DOWN, screen[0] - 2, height / 2f);
                // Timestamp the swipe 40ms apart even when injection stalls, since
                // the system cancels an edge swipe held too long before it moves.
                long eventTime = downTime;
                for (int x : new int[] { 30, 60, 120, 200, 320 }) {
                    Thread.sleep(40);
                    eventTime += 40;
                    touch(downTime, eventTime, MotionEvent.ACTION_MOVE, screen[0] - x, height / 2f);
                }
                await(view, "document.querySelector('.sideNav').getAnimations().some(a => a.playState === 'paused' && a.currentTime > 0)");
                touch(downTime, MotionEvent.ACTION_UP, screen[0] - 320, height / 2f);
                await(view, "!" + STORE + ".getters.getIsSideNavOpen");

                // A fresh tab has no app history. No callback may consume the
                // system's back-to-home preview when confirmation is disabled.
                evaluate(view, "document.querySelector('.capacitorTabletNewTab').click()");
                await(view, STORE + ".getters.getActiveTab?.loadState === 'loaded' && " +
                    "!" + STORE + ".getters.getTabHistoryState(" + STORE + ".getters.getActiveTabId).canGoBack");
                Thread.sleep(200);
                scenario.onActivity(activity -> assertTrue("Root delegates Back to Android",
                    !activity.getOnBackPressedDispatcher().hasEnabledCallbacks()));
            } finally {
                // Release any pointer if an assertion failed during the swipe.
                // Canceling keeps a system Back gesture from leaving the app,
                // which would stop its JavaScript and hide the failure.
                MotionEvent release = MotionEvent.obtain(SystemClock.uptimeMillis(), SystemClock.uptimeMillis(), MotionEvent.ACTION_CANCEL, 320, 600, 0);
                release.setSource(InputDevice.SOURCE_TOUCHSCREEN);
                try { InstrumentationRegistry.getInstrumentation().getUiAutomation().injectInputEvent(release, true); }
                finally { release.recycle(); }
            }
        }
    }

    private static void touch(long downTime, int action, float x, float y) {
        touch(downTime, SystemClock.uptimeMillis(), action, x, y);
    }

    private static void touch(long downTime, long eventTime, int action, float x, float y) {
        MotionEvent event = MotionEvent.obtain(downTime, eventTime, action, x, y, 0);
        event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        try {
            boolean injected = InstrumentationRegistry.getInstrumentation().getUiAutomation().injectInputEvent(event, true);
            if (action != MotionEvent.ACTION_CANCEL) assertTrue("Touch event injected", injected);
        } finally {
            event.recycle();
        }
    }

    private static WebView ready(ActivityScenario<MainActivity> scenario) throws Exception {
        WebView view = webView(scenario);
        await(view, "!!document.querySelector('.app') && " + STORE + ".getters.getActiveTab?.loadState === 'loaded'");
        dismissTutorial(view);
        evaluate(view, """
            (() => {
                // The shown tab's router. The app's own one adds a history entry instead of replacing one.
                const provides = document.querySelector('#app').__vue_app__._container._vnode.component.provides;
                window.__backRouter = Object.getOwnPropertySymbols(provides).map(key => provides[key])
                    .find(value => typeof value?.push === 'function' && typeof value.resolve === 'function');
                // Home is the landing page; replace it so Back at the root still asks to close the app.
                window.__backRouter.replace('/subscriptions');
            })()
            """);
        await(view, STORE + ".getters.getActiveTab.route.path === '/subscriptions'");
        return view;
    }

    private void prepareDrawer(ActivityScenario<MainActivity> scenario, WebView view) throws Exception {
        scenario.onActivity(activity -> {
            activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
        });
        evaluate(view, """
            (() => {
                const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store;
                const values = { UiScale: 85, HideSideBarOnWatchPages: true };
                for (const [key, value] of Object.entries(values)) store.commit('set' + key, value);
                // Another test can leave reduced motion on, and only the action applies a change.
                store.dispatch('updateReducedMotion', 'off');
                window.__backRouter.push('/watch/abcdefghijk');
            })()
            """);
        await(view, "innerWidth > 680 && document.querySelector('.app').classList.contains('watchSideNavOverlay')");
    }

    /** Starts a gesture at 0, then moves the finger across that share of the page. */
    private static void slide(WebView view, float fraction, int edge) {
        float width = view.getWidth();
        float x = edge == BackEventCompat.EDGE_LEFT ? fraction * width : width * (1 - fraction);
        if (fraction == 0f) {
            onMain(activity -> activity.getOnBackPressedDispatcher().dispatchOnBackStarted(new BackEventCompat(x, 400, 0, edge)));
        } else {
            onMain(activity -> activity.getOnBackPressedDispatcher().dispatchOnBackProgressed(new BackEventCompat(x, 400, fraction, edge)));
        }
    }

    private static void start(int edge) {
        onMain(activity -> activity.getOnBackPressedDispatcher().dispatchOnBackStarted(new BackEventCompat(0, 400, 0, edge)));
    }

    private static void progress(float progress, int edge) {
        onMain(activity -> activity.getOnBackPressedDispatcher().dispatchOnBackProgressed(new BackEventCompat(100, 400, progress, edge)));
    }

    /**
     * Runs on the main thread like ActivityScenario.onActivity, which first waits
     * for the thread to go idle. Playing video can postpone that indefinitely on
     * a slow device.
     */
    private static void onMain(ActivityScenario.ActivityAction<MainActivity> action) {
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            for (androidx.test.runner.lifecycle.Stage stage : new androidx.test.runner.lifecycle.Stage[] {
                    androidx.test.runner.lifecycle.Stage.RESUMED, androidx.test.runner.lifecycle.Stage.PAUSED,
                    androidx.test.runner.lifecycle.Stage.STARTED}) {
                for (android.app.Activity activity : androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
                        .getInstance().getActivitiesInStage(stage)) {
                    if (activity instanceof MainActivity) {
                        action.perform((MainActivity) activity);
                        return;
                    }
                }
            }
            throw new AssertionError("MainActivity is running");
        });
    }

    private static void await(WebView view, String condition) throws Exception {
        WebViewTestHelper.await(view, condition, 15000, "JSON.stringify({ tab: " + STORE +
            ".getters.getActiveTab, presented: " + STORE + ".getters.getPresentedTabId, " +
            "keep: " + STORE + ".getters.getKeepPlayingOnNavigation, motion: document.documentElement.dataset.reducedMotion," +
            "width: innerWidth, height: innerHeight, paused: window.__backVideo?.paused, player: document.querySelector('.ftVideoPlayer')?.className, " +
            "state: (() => { const s = window.testWatch?.()?.$refs.player?.$?.setupState; " +
            "return s && { active: s.isActiveTab, suspended: s.isPlayerSuspended, mini: s.scrollMiniPlayerActive, full: s.fullWindowEnabled }; })(), " +
            "modal: window.__modalElement && { connected: window.__modalElement.isConnected, classes: window.__modalElement.className, " +
            "opacity: getComputedStyle(window.__modalElement).opacity, animations: window.__modalElement.getAnimations().map(a => ({time:a.currentTime,state:a.playState})), " +
            "nested: window.__modalElement.hasAttribute('data-android-back-nested') }, " +
            "settingsOpen: " + STORE + ".getters.getSettingsWindowOpen, sideNav: " + STORE + ".getters.getIsSideNavOpen, " +
            "focused: document.activeElement?.className })");
    }
}
