package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.opentubex.app.WebViewTestHelper.await;
import static org.opentubex.app.WebViewTestHelper.dismissTutorial;
import static org.opentubex.app.WebViewTestHelper.evaluate;
import static org.opentubex.app.WebViewTestHelper.webView;

import android.os.SystemClock;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.webkit.WebView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONObject;
import org.json.JSONTokener;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class MobileAppearanceSettingsTest {
    @Test
    public void playerMenuPreviewKeepsItsScaledTextSize() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebView view = readyWebView(scenario);
            evaluate(view, "document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('showSettingsWindow')");
            for (String target : new String[] {
                ".settingsMenu [data-section=playback]",
                ".settingsWindow [data-settings-tab=controls]",
                "[data-settings-subpage=customize-player]",
                // On phones the control bar tab previews the player menu.
                ".interfaceCustomizer [data-settings-subpage-tab=controlBar]",
                ".interfaceCustomizer [data-preview-mode=menu]",
            }) {
                await(view, "!!document.querySelector('" + target + "')");
                evaluate(view, "document.querySelector('" + target + "').click()");
            }
            await(view, "!!document.querySelector('.previewOverflowLabel')");
            // On phones the menu preview scales a 360px wide phone player down to
            // the stage, which puts its text below WebView's default 8px minimum font size.
            JSONObject sizes = json(view, """
                (() => ({
                    expected: 11 * document.querySelector('.previewPlayer').getBoundingClientRect().width / 360,
                    actual: parseFloat(getComputedStyle(document.querySelector('.previewOverflowLabel')).fontSize),
                }))()
                """);
            assertTrue("The preview text is smaller than 8px: " + sizes, sizes.getDouble("expected") < 8);
            assertEquals("The player menu preview keeps its scaled text size", sizes.getDouble("expected"),
                sizes.getDouble("actual"), 0.1);
        }
    }

    @Test
    public void pinchGesturesKeepTheConfiguredUiScale() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebView view = readyWebView(scenario);
            scenario.onActivity(activity -> {
                // Some WebView providers, such as Vanadium, still pinch-zoom the page,
                // so the viewport must keep the UI scale even with zoom gestures enabled.
                view.getSettings().setSupportZoom(true);
                view.getSettings().setBuiltInZoomControls(true);
            });
            prepare(view);
            evaluate(view, """
                (() => {
                    const target = document.createElement('div');
                    target.id = 'pinch-test-target';
                    target.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:var(--bg-color)';
                    target.textContent = 'Pinch zoom regression';
                    document.body.append(target);
                })()
                """);
            for (int scale : new int[] {75, 150}) {
                evaluate(view, "document.querySelector('#app').__vue_app__.config.globalProperties.$store.commit('setUiScale', " + scale + ")");
                await(view, "Math.abs(window.visualViewport.scale - " + scale / 100.0 + ") < 0.01");
                for (boolean spread : new boolean[] {true, false}) {
                    pinch(view, spread);
                    Thread.sleep(300);
                    double actual = Double.parseDouble(evaluate(view, "window.visualViewport.scale"));
                    assertEquals("Pinching must keep the configured " + scale + "% UI scale", scale / 100.0, actual, 0.01);
                }
            }
        }
    }

    private static void pinch(WebView view, boolean spread) throws Exception {
        float[] geometry = new float[3];
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            int[] origin = new int[2];
            view.getLocationOnScreen(origin);
            geometry[0] = origin[0] + view.getWidth() / 2f;
            geometry[1] = origin[1] + view.getHeight() / 2f;
            geometry[2] = view.getWidth();
        });
        long downTime = SystemClock.uptimeMillis();
        float start = geometry[2] * (spread ? 0.1f : 0.35f);
        float end = geometry[2] * (spread ? 0.35f : 0.1f);
        touch(downTime, MotionEvent.ACTION_DOWN, geometry[0] - start, geometry[1]);
        MotionEvent.PointerProperties[] properties = new MotionEvent.PointerProperties[2];
        MotionEvent.PointerCoords[] coordinates = new MotionEvent.PointerCoords[2];
        for (int i = 0; i < 2; i++) {
            properties[i] = new MotionEvent.PointerProperties();
            properties[i].id = i;
            properties[i].toolType = MotionEvent.TOOL_TYPE_FINGER;
            coordinates[i] = new MotionEvent.PointerCoords();
            coordinates[i].y = geometry[1];
            coordinates[i].pressure = 1;
            coordinates[i].size = 1;
        }
        for (int step = 0; step <= 21; step++) {
            float distance = start + (end - start) * Math.min(step, 20) / 20f;
            coordinates[0].x = geometry[0] - distance;
            coordinates[1].x = geometry[0] + distance;
            int action = step == 0
                ? MotionEvent.ACTION_POINTER_DOWN | (1 << MotionEvent.ACTION_POINTER_INDEX_SHIFT)
                : step == 21 ? MotionEvent.ACTION_POINTER_UP | (1 << MotionEvent.ACTION_POINTER_INDEX_SHIFT)
                : MotionEvent.ACTION_MOVE;
            MotionEvent event = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), action,
                2, properties, coordinates, 0, 0, 1, 1, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, 0);
            InstrumentationRegistry.getInstrumentation().sendPointerSync(event);
            event.recycle();
            Thread.sleep(20);
        }
        touch(downTime, MotionEvent.ACTION_UP, geometry[0] - end, geometry[1]);
    }

    @Test
    public void tappingBesideNestedScrollbarHandleDoesNotScroll() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebView view = readyWebView(scenario);
            prepare(view);
            evaluate(view, "document.querySelector('#app').__vue_app__.config.globalProperties.$store.commit('setScrollbarThumbWidth', 4)");
            evaluate(view, "document.querySelector('.profileTrigger').click()");
            evaluate(view, """
                (() => {
                    const spacer = document.createElement('div');
                    spacer.id = 'scrollbar-touch-test-spacer';
                    spacer.style.height = '1200px';
                    document.querySelector('.quickSettingsContent').prepend(spacer);
                })()
                """);
            await(view, """
                (() => {
                    const bar = document.querySelector('.quickSettingsScroll .os-scrollbar-vertical.os-scrollbar-visible');
                    return !!bar && bar.querySelector('.os-scrollbar-handle').getBoundingClientRect().height <
                        bar.querySelector('.os-scrollbar-track').getBoundingClientRect().height / 2;
                })()
                """);
            Thread.sleep(500);
            String idleOffset = evaluate(view, "String(document.querySelector('.quickSettingsScroll').scrollTop)");
            Thread.sleep(300);
            assertEquals("The panel is idle before the touch", idleOffset,
                evaluate(view, "String(document.querySelector('.quickSettingsScroll').scrollTop)"));
            JSONObject geometry = json(view, """
                (() => {
                    const viewport = document.querySelector('.quickSettingsScroll');
                    const track = viewport.querySelector('.os-scrollbar-vertical .os-scrollbar-track').getBoundingClientRect();
                    const handle = viewport.querySelector('.os-scrollbar-vertical .os-scrollbar-handle').getBoundingClientRect();
                    const y = handle.top - track.top > 25 ? track.top + 15 : track.bottom - 15;
                    return {
                        x: track.x + track.width / 2, tapY: y,
                        handleTop: handle.top, handleBottom: handle.bottom,
                        viewportWidth: innerWidth, trackTop: track.top, trackBottom: track.bottom
                    };
                })()
                """);
            assertTrue("Tap is outside the handle: " + geometry,
                geometry.getDouble("tapY") < geometry.getDouble("handleTop") - 5 ||
                    geometry.getDouble("tapY") > geometry.getDouble("handleBottom") + 5);
            String initialOffset = evaluate(view, "String(document.querySelector('.quickSettingsScroll').scrollTop)");
            double initialScrollTop = Double.parseDouble((String) new JSONTokener(initialOffset).nextValue());
            String tapTarget = evaluate(view, "document.elementFromPoint(" + geometry.getDouble("x") + ", " +
                geometry.getDouble("tapY") + ")?.className");
            String handleTarget = evaluate(view, "document.elementFromPoint(" + geometry.getDouble("x") + ", " +
                (geometry.getDouble("handleTop") + geometry.getDouble("handleBottom")) / 2 + ")?.className");
            assertTrue("The handle must remain draggable: " + handleTarget,
                handleTarget.contains("os-scrollbar-handle"));
            assertTrue("Track touches should reach the content: " + tapTarget,
                !tapTarget.contains("os-scrollbar"));
            float[] screenPoint = new float[2];
            float[] handlePoint = new float[2];
            float[] dragPoint = new float[2];
            scenario.onActivity(activity -> {
                int[] origin = new int[2];
                view.getLocationOnScreen(origin);
                double scale = view.getWidth() / geometry.optDouble("viewportWidth");
                screenPoint[0] = origin[0] + (float) (geometry.optDouble("x") * scale);
                screenPoint[1] = origin[1] + (float) (geometry.optDouble("tapY") * scale);
                handlePoint[0] = screenPoint[0];
                handlePoint[1] = origin[1] + (float) ((geometry.optDouble("handleTop") +
                    geometry.optDouble("handleBottom")) / 2 * scale);
                dragPoint[0] = handlePoint[0];
                double roomAbove = geometry.optDouble("handleTop") - geometry.optDouble("trackTop");
                double roomBelow = geometry.optDouble("trackBottom") - geometry.optDouble("handleBottom");
                double direction = roomBelow > roomAbove ? 1 : -1;
                dragPoint[1] = handlePoint[1] + (float) (direction * 40 * scale);
            });
            long downTime = SystemClock.uptimeMillis();
            for (int action : new int[] {MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP}) {
                touch(downTime, action, screenPoint[0], screenPoint[1]);
                if (action != MotionEvent.ACTION_UP) Thread.sleep(40);
            }
            Thread.sleep(300);
            assertEquals("Tapping the scrollbar track must not jump the panel (target: " + tapTarget + ")", initialOffset,
                evaluate(view, "String(document.querySelector('.quickSettingsScroll').scrollTop)"));
            downTime = SystemClock.uptimeMillis();
            for (int action : new int[] {MotionEvent.ACTION_DOWN, MotionEvent.ACTION_MOVE, MotionEvent.ACTION_UP}) {
                float[] target = action == MotionEvent.ACTION_DOWN ? handlePoint : dragPoint;
                touch(downTime, action, target[0], target[1]);
                if (action != MotionEvent.ACTION_UP) Thread.sleep(40);
            }
            await(view, "Math.abs(document.querySelector('.quickSettingsScroll').scrollTop - " +
                initialScrollTop + ") > 10");
        }
    }

    @Test
    public void bottomNavigationFollowsPageScrollAtDifferentScales() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebView view = readyWebView(scenario);
            // First-run tutorial makes the navigation inert and locks native scrolling.
            dismissTutorial(view);
            prepare(view);
            evaluate(view, """
                (() => {
                    const content = document.createElement('div');
                    content.id = 'mobile-navigation-scroll-fixture';
                    content.style.height = '4000px';
                    // A native test viewport exercises real DOM scroll events.
                    const nested = document.createElement('div');
                    nested.id = 'mobile-navigation-nested-fixture';
                    nested.style.cssText = 'height:100px;overflow:auto';
                    const inner = document.createElement('div');
                    inner.style.height = '1000px';
                    nested.append(inner);
                    nested.addEventListener('scroll', () => { nested.dataset.scrolled = 'true'; });
                    content.append(nested);
                    document.querySelector('.routerView').append(content);
                })()
                """);
            for (int scale : new int[] {100, 125, 150}) {
                evaluate(view, "document.querySelector('#app').__vue_app__.config.globalProperties.$store.commit('setUiScale', " + scale + ")");
                await(view, "Math.abs(window.visualViewport.scale - " + scale / 100.0 + ") < 0.01");
                evaluate(view, "window.scrollTo(0, 0)");
                await(view, "window.scrollY === 0 && !document.querySelector('.sideNav').classList.contains('scrollHidden')");
                evaluate(view, "document.querySelector('#mobile-navigation-nested-fixture').scrollTop = 0");
                await(view, "document.querySelector('#mobile-navigation-nested-fixture').scrollTop === 0");
                evaluate(view, "(() => { const nested = document.querySelector('#mobile-navigation-nested-fixture'); delete nested.dataset.scrolled; nested.scrollTop = 400; })()");
                await(view, "(() => { const nested = document.querySelector('#mobile-navigation-nested-fixture'); return nested.scrollTop === 400 && nested.dataset.scrolled === 'true'; })()");
                assertEquals("Nested scrolling leaves the navigation visible", "true", evaluate(view,
                    "!document.querySelector('.sideNav').classList.contains('scrollHidden') && window.scrollY === 0"));
                evaluate(view, "window.__navigationPageHeight = document.scrollingElement.scrollHeight; window.scrollTo(0, 400)");
                await(view, "document.querySelector('.sideNav').getBoundingClientRect().top >= window.innerHeight - 1");
                assertEquals("Hiding keeps the page height and scroll position stable", "true", evaluate(view,
                    "document.scrollingElement.scrollHeight === window.__navigationPageHeight && Math.abs(window.scrollY - 400) <= 1"));
                evaluate(view, "window.scrollTo(0, 360)");
                await(view, """
                    (() => {
                        const nav = document.querySelector('.sideNav');
                        const rect = nav.getBoundingClientRect();
                        return !nav.classList.contains('scrollHidden') && rect.top < window.innerHeight - 40 &&
                            Math.abs(rect.bottom - window.innerHeight) <= 1;
                    })()
                    """);
                evaluate(view, "window.scrollTo(0, 600)");
                await(view, "document.querySelector('.sideNav').classList.contains('scrollHidden')");
                evaluate(view, "document.querySelector('.sideNav .navOption').focus({ preventScroll: true })");
                assertEquals("Navigation receives keyboard focus: " + evaluate(view,
                    "JSON.stringify({ active: document.activeElement.outerHTML, inert: document.querySelector('.sideNav').inert, prompts: document.querySelector('#app').__vue_app__.config.globalProperties.$store.getters.isAnyPromptOpen })"),
                    "true", evaluate(view, "document.activeElement === document.querySelector('.sideNav .navOption')"));
                await(view, "!document.querySelector('.sideNav').classList.contains('scrollHidden')");
                evaluate(view, "document.activeElement.blur(); window.scrollTo(0, 800)");
                await(view, "document.querySelector('.sideNav').classList.contains('scrollHidden')");
                evaluate(view, "window.scrollTo(0, 0)");
                await(view, "!document.querySelector('.sideNav').classList.contains('scrollHidden')");
            }
            evaluate(view, "window.scrollTo(0, 400)");
            await(view, "document.querySelector('.sideNav').classList.contains('scrollHidden')");
            evaluate(view, "document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/userplaylists')");
            await(view, "document.querySelector('#app').__vue_app__.config.globalProperties.$route.path === '/userplaylists' && !document.querySelector('.sideNav').classList.contains('scrollHidden')");
        }
    }

    private static final String SCROLL_STATE = """
        (() => {
            const viewport = document.querySelector('.quickSettingsMenu .quickSettingsScroll');
            const content = viewport.querySelector('.quickSettingsContent');
            const contentEnd = content.getBoundingClientRect().bottom -
                viewport.getBoundingClientRect().top - viewport.clientTop + viewport.scrollTop +
                (parseFloat(getComputedStyle(viewport).paddingBottom) || 0);
            const range = Math.max(0, contentEnd - viewport.clientHeight);
            const scrollbar = viewport.querySelector('.os-scrollbar-vertical');
            const track = scrollbar.querySelector('.os-scrollbar-track').getBoundingClientRect();
            const thumb = scrollbar.querySelector('.os-scrollbar-handle').getBoundingClientRect();
            const overflow = range > 1;
            return {
                range, offset: viewport.scrollTop,
                atEnd: Math.abs(viewport.scrollTop - range) <= 1,
                scrollbarMatches: overflow
                    ? scrollbar.classList.contains('os-scrollbar-visible') &&
                        Math.abs(thumb.height - track.height * viewport.clientHeight / contentEnd) <= 2 &&
                        Math.abs(thumb.bottom - track.bottom) <= 2
                    : !scrollbar.classList.contains('os-scrollbar-visible') ||
                        scrollbar.classList.contains('os-scrollbar-unusable')
            };
        })()
        """;

    @Test
    public void reducingScaleClampsQuickSettingsAndUpdatesRenderedScrollbar() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebView view = readyWebView(scenario);
            prepare(view);
            evaluate(view, "document.querySelector('.profileTrigger').click()");
            await(view, "!!document.querySelector('.quickSettingsContent') && !!document.querySelector('.quickSettingsScroll .os-scrollbar-handle')");
            evaluate(view, """
                (() => {
                    const viewport = document.querySelector('.quickSettingsScroll');
                    viewport.scrollTop = viewport.scrollHeight;
                })()
                """);
            await(view, "(() => { const state = " + SCROLL_STATE + "; return state.offset > 0 && state.atEnd && state.scrollbarMatches; })()");
            JSONObject before = json(view, SCROLL_STATE);
            evaluate(view, "document.querySelector('#app').__vue_app__.config.globalProperties.$store.commit('setUiScale', 75)");
            await(view, "Math.abs(window.visualViewport.scale - 0.75) < 0.01");
            await(view, "(() => { const state = " + SCROLL_STATE + "; return state.atEnd && state.scrollbarMatches; })()");
            JSONObject after = json(view, SCROLL_STATE);
            assertTrue("Reducing scale grows the viewport and shortens its scroll range: " + before + " -> " + after,
                after.getDouble("range") < before.getDouble("range") - 1);
        }
    }

    @Test
    public void dynamicColorsFollowNativePaletteAndClearWhenDisabled() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebView view = readyWebView(scenario);
            prepare(view);
            String store = "document.querySelector('#app').__vue_app__.config.globalProperties.$store";
            evaluate(view, "document.querySelector('.profileTrigger').click()");
            await(view, "!!document.querySelector('.quickSettingsContent select')");
            if (android.os.Build.VERSION.SDK_INT < 31) {
                // Without a wallpaper palette, Dynamic colors follows the selected accent.
                assertEquals("Dynamic option remains available on older Android", "true", evaluate(view,
                    "!!document.querySelector('.quickSettingsContent option[value=dynamic]')"));
                return;
            }
            await(view, "!!document.querySelector('.quickSettingsContent option[value=dynamic]')");
            evaluate(view, store + ".commit('setBaseTheme', 'dynamic')");
            String primary = "document.body.style.getPropertyValue('--primary-color')";
            String actualPrimary = awaitSimilarColor(view, "Renderer uses the actual system accent", systemAccent(), primary);
            assertEquals("Dynamic fields, tracks and text retain accessible contrast", "true", evaluate(view,
                """
                (() => {
                    const style = getComputedStyle(document.body);
                    const color = name => style.getPropertyValue(name).trim();
                    const luminance = hex => hex.slice(1).match(/../g).map(channel => {
                        const value = parseInt(channel, 16) / 255;
                        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
                    }).reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
                    const contrast = (a, b) => {
                        const values = [luminance(color(a)), luminance(color(b))].sort((a, b) => b - a);
                        return (values[0] + 0.05) / (values[1] + 0.05);
                    };
                    const surfaces = ['--bg-color', '--card-bg-color', '--search-bar-color'];
                    return document.body.classList.contains('dynamicColors') &&
                        color('--search-bar-color') !== color('--card-bg-color') &&
                        // Hovered menu and suggestion rows only hold text.
                        [...surfaces, '--dropdown-item-hover-color'].every(background =>
                            ['--primary-text-color', '--secondary-text-color', '--link-color', '--red-500'].every(
                                foreground => contrast(foreground, background) >= 4.5)) &&
                        surfaces.every(background =>
                            // Unchecked switch tracks are outlined with the secondary text color.
                            ['--input-border-color', '--slider-track-color',
                             '--toggle-checked-track-color', '--scrollbar-color-hover'].every(
                                foreground => contrast(foreground, background) >= 3)) &&
                        contrast('--toggle-thumb-color', '--toggle-track-color') >= 3 &&
                        contrast('--toggle-checked-thumb-color', '--toggle-checked-track-color') >= 3;
                })()
                """));
            evaluate(view, "document.body.style.removeProperty('--primary-color')");
            scenario.onActivity(activity -> activity.onConfigurationChanged(
                new android.content.res.Configuration(activity.getResources().getConfiguration())));
            await(view, primary + ".toLowerCase() === '" + actualPrimary + "'");
            evaluate(view, store + ".commit('setBaseTheme', 'light')");
            await(view, primary + " === '' && document.body.classList.contains('light')");
            assertEquals("Dynamic backgrounds are removed", "\"\"", evaluate(view,
                "document.body.style.getPropertyValue('--bg-color')"));
        }
    }

    @Test
    public void dynamicBackgroundRespectsSystemThemeOverlays() throws Exception {
        // Android 14 added the Material 3 surface roles that dynamic colors resolve to.
        org.junit.Assume.assumeTrue(android.os.Build.VERSION.SDK_INT >= 34);
        android.content.Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        boolean dark = (context.getResources().getConfiguration().uiMode &
            android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
            android.content.res.Configuration.UI_MODE_NIGHT_YES;
        // Some distributions offer pure-black system surfaces, which the background keeps.
        boolean blackSurface = dark && (context.getColor(android.R.color.system_neutral1_900) & 0xffffff) == 0;
        String expected = blackSurface ? "#000000" : String.format(java.util.Locale.ROOT, "#%06x", context.getColor(
            dark ? android.R.color.system_surface_dark : android.R.color.system_surface_light) & 0xffffff);
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebView view = readyWebView(scenario);
            String store = "document.querySelector('#app').__vue_app__.config.globalProperties.$store";
            evaluate(view, store + ".commit('setBaseTheme', 'dynamic')");
            evaluate(view, store + ".commit('setSettingsWindowMinimized', false); " +
                store + ".commit('setSettingsWindowOpen', true)");
            String background = "document.body.style.getPropertyValue('--bg-color')";
            await(view, "!!document.querySelector('.settingsWindow')");
            String actualBackground = awaitSimilarColor(view,
                "Dynamic background respects system dark-theme overlays", expected, background);
            String expectedCard = String.format(java.util.Locale.ROOT, "#%06x", context.getColor(dark
                ? android.R.color.system_surface_container_low_dark
                : android.R.color.system_surface_container_low_light) & 0xffffff);
            String actualCard = (String) new JSONTokener(evaluate(view,
                "document.body.style.getPropertyValue('--card-bg-color').toLowerCase()")).nextValue();
            if (blackSurface) {
                assertTrue("Cards remain distinguishable above pure-black backgrounds", !actualCard.equals("#000000"));
            } else {
                assertSimilarColor("Cards use the system's low surface container", expectedCard, actualCard);
            }
            assertEquals("The visible settings panel uses the background", JSONObject.quote(rgb(actualBackground)),
                evaluate(view, "getComputedStyle(document.querySelector('.settingsWindow')).backgroundColor"));
            assertEquals("The status-bar inset uses the card surface", JSONObject.quote(rgb(actualCard)),
                evaluate(view, "getComputedStyle(document.querySelector('.app'), '::before').backgroundColor"));
            evaluate(view, "document.body.style.removeProperty('--bg-color')");
            scenario.onActivity(activity -> activity.onConfigurationChanged(
                new android.content.res.Configuration(activity.getResources().getConfiguration())));
            await(view, background + ".toLowerCase() === '" + actualBackground + "'");
        }
    }

    /**
     * The app resolves Material 3 roles from the wallpaper palette itself, which
     * can round a channel differently from Android's own roles.
     */
    private static boolean similarColor(String expected, String actual) {
        if (!actual.matches("#[0-9a-f]{6}")) return false;
        int a = Integer.parseInt(expected.substring(1), 16);
        int b = Integer.parseInt(actual.substring(1), 16);
        for (int shift = 0; shift <= 16; shift += 8) {
            if (Math.abs(((a >> shift) & 255) - ((b >> shift) & 255)) > 2) return false;
        }
        return true;
    }

    private static void assertSimilarColor(String message, String expected, String actual) {
        assertTrue(message + ": expected " + expected + " but was " + actual, similarColor(expected, actual));
    }

    private static String systemAccent() {
        android.content.Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        boolean dark = (context.getResources().getConfiguration().uiMode &
            android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
            android.content.res.Configuration.UI_MODE_NIGHT_YES;
        int color = context.getResources().getIdentifier(
            "system_accent1_" + (dark ? "200" : "600"), "color", "android");
        return String.format(java.util.Locale.ROOT, "#%06x", context.getColor(color) & 0xffffff);
    }

    /**
     * The app asks for the system's colors only after its startup splash, and a dynamic
     * theme selected before they arrive shows a default palette until then.
     */
    private static String awaitSimilarColor(WebView view, String message, String expected, String color) throws Exception {
        long deadline = SystemClock.uptimeMillis() + 15000;
        for (;;) {
            String actual = (String) new JSONTokener(evaluate(view, color + ".toLowerCase()")).nextValue();
            if (similarColor(expected, actual)) return actual;
            if (SystemClock.uptimeMillis() >= deadline) assertSimilarColor(message, expected, actual);
            Thread.sleep(50);
        }
    }

    private static String rgb(String hex) {
        int rgb = Integer.parseInt(hex.substring(1), 16);
        return "rgb(" + ((rgb >> 16) & 255) + ", " + ((rgb >> 8) & 255) + ", " + (rgb & 255) + ")";
    }

    @Test
    public void systemPaletteChangeUpdatesTheExistingWebView() throws Exception {
        org.junit.Assume.assumeTrue(android.os.Build.VERSION.SDK_INT >= 31);
        android.content.Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        android.app.UiAutomation automation = InstrumentationRegistry.getInstrumentation().getUiAutomation();
        automation.adoptShellPermissionIdentity(android.Manifest.permission.WRITE_SECURE_SETTINGS);
        String setting = "theme_customization_overlay_packages";
        String originalPalette = android.provider.Settings.Secure.getString(context.getContentResolver(), setting);
        String store = "document.querySelector('#app').__vue_app__.config.globalProperties.$store";
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebView view = readyWebView(scenario);
            evaluate(view, store + ".dispatch('updateBaseTheme', 'dynamic').then(() => window.__themeSaved = true)");
            await(view, "window.__themeSaved === true");
            String originalColor = JSONObject.quote(awaitSimilarColor(view, "Renderer uses the original system accent",
                systemAccent(), "document.body.style.getPropertyValue('--primary-color')"));
            String seed = originalPalette != null && originalPalette.contains("FF0066") ? "6750A4" : "FF0066";
            android.provider.Settings.Secure.putString(context.getContentResolver(), setting,
                new JSONObject()
                    .put("android.theme.customization.system_palette", seed)
                    .put("android.theme.customization.accent_color", seed)
                    .put("android.theme.customization.color_source", "preset")
                    .put("android.theme.customization.theme_style", "TONAL_SPOT")
                    .toString());
            await(view, store + ".getters.getBaseTheme === 'dynamic' && " +
                "document.body.style.getPropertyValue('--primary-color') !== '' && " +
                "document.body.style.getPropertyValue('--primary-color').toLowerCase() !== " + originalColor);
        } finally {
            android.provider.Settings.Secure.putString(context.getContentResolver(), setting, originalPalette);
            automation.dropShellPermissionIdentity();
        }
    }

    private static void touch(long downTime, int action, float x, float y) {
        MotionEvent event = WebViewTestHelper.touchEvent(downTime, SystemClock.uptimeMillis(), action, x, y);
        InstrumentationRegistry.getInstrumentation().sendPointerSync(event);
        event.recycle();
    }

    private static WebView readyWebView(ActivityScenario<MainActivity> scenario) throws Exception {
        WebView view = webView(scenario);
        await(view, "!!document.querySelector('#app')?.__vue_app__?.config.globalProperties.$store && !!document.querySelector('.profileTrigger')");
        return view;
    }

    private static void prepare(WebView view) throws Exception {
        evaluate(view, """
            (() => {
                const app = document.querySelector('#app').__vue_app__.config.globalProperties;
                const values = {
                    UiScale: 150, CapacitorLayoutMode: 'phone', EnableDownloads: true,
                    MoveDownloadsToAppHeader: true, MoveSettingsToAppHeader: true,
                    HideHeaderLogo: false, HideSearchBar: false, AlwaysShowMobileSearchBar: false,
                    AlwaysShowScrollbars: true,
                    FetchSubscriptionsAutomatically: false,
                    QuickSettings: ['baseTheme', 'mainColor', 'uiScale', 'thumbnailSize',
                        'defaultQuality', 'defaultPlayback', 'playNextVideo',
                        'enableSubtitlesByDefault', 'listType', 'playlistViewType',
                        'hideRecommendedVideos', 'hideComments', 'currentLocale', 'region']
                };
                for (const [key, value] of Object.entries(values)) app.$store.commit('set' + key, value);
                // Keep first-run UI out of the measured header without changing tutorial progress.
                const style = document.createElement('style');
                style.textContent = '.tutorialOverlay { display: none !important; }';
                document.head.append(style);
                app.$router.push('/history');
            })()
            """);
        await(view, "Math.abs(window.visualViewport.scale - 1.5) < 0.01 && document.querySelector('#app').__vue_app__.config.globalProperties.$route.path === '/history'");
        assertTrue("Run this regression on a portrait phone with at most 440 CSS pixels at 100% scale",
            "true".equals(evaluate(view, "window.visualViewport.width * window.visualViewport.scale <= 440")));
    }

    private static JSONObject json(WebView view, String expression) throws Exception {
        return new JSONObject((String) new JSONTokener(evaluate(view, "JSON.stringify(" + expression + ")")).nextValue());
    }
}
