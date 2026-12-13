package org.opentubex.app;

import static org.junit.Assert.*;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.net.Uri;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.app.Instrumentation;
import android.app.Activity;
import org.json.JSONArray;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.lifecycle.Lifecycle;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

@RunWith(AndroidJUnit4.class)
public class AppIconTest {
    @Test
    public void missingLauncherIconDoesNotPreventStartup() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String original = AppIconPlugin.current(context);
        try {
            for (ActivityInfo alias : AppIconPlugin.aliases(context)) {
                context.getPackageManager().setComponentEnabledSetting(
                    new ComponentName(context.getPackageName(), alias.name),
                    PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP);
            }
            try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
                assertEquals(Lifecycle.State.RESUMED, scenario.getState());
            }
        } finally {
            AppIconPlugin.select(context, original);
        }
    }

    @Test
    public void recentsUsesSelectedIconOnLaunchAndAfterSelection() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String original = AppIconPlugin.current(context);
        try {
            AppIconPlugin.select(context, "dracula");
            try (LauncherSession scenario = LauncherSession.launch(context)) {
                awaitApp(scenario);
                assertRecentsIcon(scenario, "dracula");
                evaluate(scenario, "document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('showSettingsWindow')");
                await(scenario, "!!document.querySelector('.settingsMenu [data-section=appearance]')");
                evaluate(scenario, "document.querySelector('.settingsMenu [data-section=appearance]').click()");
                await(scenario, "!!document.querySelector('.appIconSettingsButton')");
                evaluate(scenario, "document.querySelector('.appIconSettingsButton').click()");
                await(scenario, "!!document.querySelector('.appIconPresets:not(:disabled) input:checked')");
                evaluate(scenario, "document.querySelector('.appIconPreset input[value=light]').click()");
                await(scenario, "!!document.querySelector('.appIconAppliedPrompt')");
                assertRecentsIcon(scenario, "light");
                tap(scenario, ".appIconAppliedPrompt button:last-child");
            }
            try (LauncherSession scenario = LauncherSession.launch(context)) {
                awaitApp(scenario);
                assertRecentsIcon(scenario, "light");
            }
        } finally {
            AppIconPlugin.select(context, original);
        }
    }

    private static void assertRecentsIcon(LauncherSession scenario, String preset) throws Exception {
        // The system updates the recent task's description asynchronously.
        long deadline = SystemClock.uptimeMillis() + 5000;
        String mismatch;
        while ((mismatch = recentsIconMismatch(scenario, preset)) != null && SystemClock.uptimeMillis() < deadline) {
            Thread.sleep(100);
        }
        assertNull(mismatch, mismatch);
    }

    /** Reads the icon on the main thread, so assertions stay on the test thread. */
    private static String recentsIconMismatch(LauncherSession scenario, String preset) {
        AtomicReference<String> mismatch = new AtomicReference<>();
        scenario.onActivity(activity -> {
            try {
                int icon = activity.getPackageManager().getActivityInfo(
                    new ComponentName(activity.getPackageName(), "org.opentubex.app.launcher." + preset),
                    PackageManager.MATCH_DISABLED_COMPONENTS).getIconResource();
                android.app.ActivityManager manager = activity.getSystemService(android.app.ActivityManager.class);
                android.app.ActivityManager.RecentTaskInfo task = manager.getAppTasks().stream()
                    .map(android.app.ActivityManager.AppTask::getTaskInfo)
                    .filter(info -> info.id == activity.getTaskId()).findFirst().orElse(null);
                android.graphics.Bitmap actual = task == null ? null : task.taskDescription.getIcon();
                if (actual == null) {
                    mismatch.set("Recent apps has the selected bitmap");
                    return;
                }
                android.graphics.Bitmap expected = android.graphics.Bitmap.createBitmap(
                    actual.getWidth(), actual.getHeight(), android.graphics.Bitmap.Config.ARGB_8888);
                android.graphics.drawable.Drawable drawable = activity.getDrawable(icon);
                drawable.setBounds(0, 0, expected.getWidth(), expected.getHeight());
                drawable.draw(new android.graphics.Canvas(expected));
                if (!actual.sameAs(expected)) mismatch.set("Recent apps should use " + preset);
            } catch (PackageManager.NameNotFoundException error) {
                mismatch.set(error.toString());
            }
        });
        return mismatch.get();
    }

    @Test
    public void dismissKeepsLauncherStartedActivityOpen() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String original = AppIconPlugin.current(context);
        String chosen = original.equals("dracula") ? "light" : "dracula";
        try (LauncherSession scenario = LauncherSession.launch(context)) {
            awaitApp(scenario);
            evaluate(scenario, "document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('showSettingsWindow')");
            await(scenario, "!!document.querySelector('.settingsMenu [data-section=appearance]')");
            evaluate(scenario, "document.querySelector('.settingsMenu [data-section=appearance]').click()");
            await(scenario, "!!document.querySelector('.appIconSettingsButton')");
            evaluate(scenario, "document.querySelector('.appIconSettingsButton').click()");
            await(scenario, "!!document.querySelector('.appIconPresets:not(:disabled) input:checked')");
            String preset = ".appIconPreset input[value=" + chosen + "]";
            evaluate(scenario, "document.querySelector('" + preset + "').scrollIntoView({ block: 'center' })");
            tap(scenario, preset);
            await(scenario, "!!document.querySelector('.appIconAppliedPrompt')");
            tap(scenario, ".appIconAppliedPrompt button:last-child");
            await(scenario, "!document.querySelector('.appIconAppliedPrompt')");
            // PackageManager can defer its component-change broadcast by ten
            // seconds after boot. Dismiss must survive that deferred work too.
            long deadline = SystemClock.uptimeMillis() + 12000;
            while (SystemClock.uptimeMillis() < deadline) {
                assertEquals("Dismiss keeps the launcher-started activity open", Lifecycle.State.RESUMED, scenario.getState());
                Thread.sleep(250);
            }
            assertEquals(chosen, AppIconPlugin.current(context));
            evaluate(scenario, "window.iconTestStillRunning = true");
            InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_HOME);
            long stopDeadline = SystemClock.uptimeMillis() + 5000;
            while (scenario.getState().isAtLeast(Lifecycle.State.STARTED) && SystemClock.uptimeMillis() < stopDeadline) {
                Thread.sleep(100);
            }
            assertEquals("Home stops the app before relaunching it", Lifecycle.State.CREATED, scenario.getState());
            context.startActivity(context.getPackageManager().getLaunchIntentForPackage(context.getPackageName()));
            long resumeDeadline = SystemClock.uptimeMillis() + 5000;
            while (scenario.getState() != Lifecycle.State.RESUMED && SystemClock.uptimeMillis() < resumeDeadline) {
                Thread.sleep(100);
            }
            assertEquals("Launcher returns to the existing app", Lifecycle.State.RESUMED, scenario.getState());
            assertEquals("true", evaluate(scenario, "window.iconTestStillRunning === true"));
        } finally {
            AppIconPlugin.select(context, original);
        }
    }

    @Test
    public void pickerChangesNativeIconAndKeepsShortcuts() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String original = AppIconPlugin.current(context);
        ShortcutManager shortcuts = context.getSystemService(ShortcutManager.class);
        AppIconPlugin.select(context, "default");
        try (LauncherSession scenario = LauncherSession.launch(context)) {
            awaitApp(scenario);
            evaluate(scenario, """
                window.iconTestApp = document.querySelector('#app').__vue_app__.config.globalProperties;
                window.iconTestOriginalScale = iconTestApp.$store.getters.getUiScale;
                window.iconTestOriginalTheme = iconTestApp.$store.getters.getBaseTheme;
                iconTestApp.$store.dispatch('showSettingsWindow');
                """);
            await(scenario, "!!document.querySelector('.settingsMenu [data-section=appearance]')");
            evaluate(scenario, "document.querySelector('.settingsMenu [data-section=appearance]').click()");
            await(scenario, "!!document.querySelector('.appIconSettingsButton')");
            assertEquals("true", evaluate(scenario, "!!document.querySelector('.appIconActions .appIconSettingsButton') && !document.querySelector('.customThemeActions .appIconSettingsButton')"));
            assertEquals("0", evaluate(scenario, "document.querySelectorAll('.appIconPresets').length"));
            evaluate(scenario, "document.querySelector('.appIconSettingsButton').click()");
            await(scenario, "!!document.querySelector('.appIconPresets:not(:disabled) input:checked')");
            assertEquals("true", evaluate(scenario, "!!document.querySelector('.settingsSubpageScroll .appIconPresets')"));
            await(scenario, "[...document.querySelectorAll('.appIconPreset img')].every(img => img.complete && img.naturalWidth > 0)");
            assertEquals("31", evaluate(scenario, "document.querySelectorAll('.appIconPreset').length"));

            ShortcutInfo shortcut = new ShortcutInfo.Builder(context, "icon-test")
                .setShortLabel("Icon test")
                .setIntent(new Intent(context, MainActivity.class).setAction(Intent.ACTION_VIEW))
                .build();
            assertTrue(shortcuts.addDynamicShortcuts(List.of(shortcut)));
            evaluate(scenario, "document.querySelector('.appIconPreset input[value=dracula]').click()");
            await(scenario, "!document.querySelector('.appIconPresets').disabled && document.querySelector('.appIconPreset input:checked').value === 'dracula'");
            assertEquals("dracula", AppIconPlugin.current(context));
            await(scenario, "!!document.querySelector('.appIconAppliedPrompt')");
            tap(scenario, ".appIconAppliedPrompt button:last-child");
            await(scenario, "!document.querySelector('.appIconAppliedPrompt')");
            Thread.sleep(2500);
            assertEquals(Lifecycle.State.RESUMED, scenario.getState());
            assertEquals("dracula", AppIconPlugin.current(context));
            ShortcutInfo updated = shortcuts.getDynamicShortcuts().stream()
                .filter(item -> item.getId().equals("icon-test")).findFirst().orElseThrow();
            assertEquals("org.opentubex.app.launcher.dracula", updated.getActivity().getClassName());
            assertEquals("Icon test", updated.getShortLabel().toString());
            assertEquals(MainActivity.class.getName(), updated.getIntent().getComponent().getClassName());

            try {
                for (String theme : List.of("light", "dark")) {
                    evaluate(scenario, "iconTestApp.$store.commit('setBaseTheme', '" + theme + "')");
                    for (int scale : new int[] {85, 125, 200}) {
                        evaluate(scenario, "document.querySelector('.appIconPreset:last-child').scrollIntoView({ block: 'end' })");
                        evaluate(scenario, "iconTestApp.$store.dispatch('updateUiScale', " + scale + ")");
                        await(scenario, "[...document.querySelectorAll('.appIconPreset')].every(el => { const r = el.getBoundingClientRect(); const p = el.parentElement.getBoundingClientRect(); return r.left >= p.left - 1 && r.right <= p.right + 1 })");
                        await(scenario, "(() => { const host = document.querySelector('.settingsSubpageScroll'); const viewport = host.querySelector('[data-overlayscrollbars-viewport]') || host; const last = document.querySelector('.appIconPreset:last-child').getBoundingClientRect(); const rect = viewport.getBoundingClientRect(); const padding = parseFloat(getComputedStyle(viewport).paddingBottom) * rect.height / viewport.offsetHeight; return viewport.scrollTop === 0 || last.bottom >= rect.bottom - padding - 2 })()");
                        await(scenario, """
                            (() => {
                              const host = document.querySelector('.settingsSubpageScroll');
                              const viewport = host.querySelector('[data-overlayscrollbars-viewport]') || host;
                              const bar = host.querySelector('.os-scrollbar-vertical');
                              if (!bar) return false;
                              const overflow = viewport.scrollHeight > viewport.clientHeight + 1;
                              if (bar.classList.contains('os-scrollbar-unusable') === overflow) return false;
                              if (!overflow) return true;
                              const track = bar.querySelector('.os-scrollbar-track');
                              const handle = bar.querySelector('.os-scrollbar-handle');
                              const trackRect = track.getBoundingClientRect();
                              const handleRect = handle.getBoundingClientRect();
                              const minSize = parseFloat(getComputedStyle(handle).minHeight) || 0;
                              const ratio = Math.min(1, Math.max(minSize / track.clientHeight, viewport.clientHeight / viewport.scrollHeight));
                              const offset = (trackRect.height - handleRect.height) * viewport.scrollTop / (viewport.scrollHeight - viewport.clientHeight);
                              return Math.abs(handleRect.height - ratio * trackRect.height) < 2 &&
                                Math.abs(handleRect.top - trackRect.top - offset) < 2;
                            })()
                            """);
                    }
                }
            } finally {
                evaluate(scenario, "iconTestApp.$store.commit('setBaseTheme', iconTestOriginalTheme)");
                evaluate(scenario, "iconTestApp.$store.dispatch('updateUiScale', iconTestOriginalScale)");
            }
            evaluate(scenario, "document.querySelector('.appIconPreset:last-child').scrollIntoView({ block: 'end' })");
            evaluate(scenario, "document.querySelector('.settingsBackButton').click()");
            await(scenario, "!document.querySelector('.appIconPresets')");
            evaluate(scenario, "document.querySelector('.appIconSettingsButton').click()");
            await(scenario, "!!document.querySelector('.appIconPreset input:checked') && document.querySelector('.appIconPreset input:checked').value === 'dracula'");
            await(scenario, "(() => { const host = document.querySelector('.settingsSubpageScroll'); return (host.querySelector('[data-overlayscrollbars-viewport]') || host).scrollTop === 0 })()");
            evaluate(scenario, "document.querySelector('.appIconPreset input[value=default]').click()");
            await(scenario, "!document.querySelector('.appIconPresets').disabled && document.querySelector('.appIconPreset input:checked').value === 'default'");
            assertEquals("default", AppIconPlugin.current(context));
            await(scenario, "!!document.querySelector('.appIconAppliedPrompt')");
            // Process restart is checked externally in _scripts/android/test-app-icon-restart.mjs:
            // killing the app would also terminate this instrumentation runner.
            tap(scenario, ".appIconAppliedPrompt button:last-child");
            await(scenario, "!document.querySelector('.appIconAppliedPrompt')");
        } finally {
            shortcuts.removeDynamicShortcuts(List.of("icon-test"));
            AppIconPlugin.select(context, original);
        }
    }

    @Test
    public void presetsKeepExactlyOneLauncherAndPreserveDeepLinks() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String original = AppIconPlugin.current(context);
        PackageManager manager = context.getPackageManager();
        try {
            for (ActivityInfo alias : AppIconPlugin.aliases(context)) {
                String name = alias.name.substring(alias.name.lastIndexOf('.') + 1);
                AppIconPlugin.select(context, name);
                assertEquals(name, AppIconPlugin.current(context));
                Intent launcher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
                    .setPackage(context.getPackageName());
                assertEquals(1, manager.queryIntentActivities(launcher, 0).size());
                assertEquals(alias.name, manager.getLaunchIntentForPackage(context.getPackageName()).getComponent().getClassName());
                // Android TV and Google TV list the app once, with the selected preset.
                Intent tvLauncher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LEANBACK_LAUNCHER)
                    .setPackage(context.getPackageName());
                assertEquals(1, manager.queryIntentActivities(tvLauncher, 0).size());
                assertEquals(alias.name, manager.getLeanbackLaunchIntentForPackage(context.getPackageName()).getComponent().getClassName());
                assertNotEquals(PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                    manager.getComponentEnabledSetting(new ComponentName(context, MainActivity.class)));
                Intent link = new Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/watch?v=test"))
                    .addCategory(Intent.CATEGORY_BROWSABLE).setPackage(context.getPackageName());
                assertEquals(MainActivity.class.getName(), manager.resolveActivity(link, 0).activityInfo.name);
            }
            String before = AppIconPlugin.current(context);
            try {
                AppIconPlugin.select(context, "not-a-preset");
                fail("Unknown presets must be rejected");
            } catch (IllegalArgumentException expected) {
                assertEquals(before, AppIconPlugin.current(context));
            }
            AppIconPlugin.select(context, "dracula");
            try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class);
                 ActivityRecreation<MainActivity> recreation = new ActivityRecreation<>(scenario, MainActivity.class)) {
                recreation.recreate();
                assertEquals("dracula", AppIconPlugin.current(context));
            }
            AppIconPlugin.select(context, "default");
            assertEquals("default", AppIconPlugin.current(context));
        } finally {
            AppIconPlugin.select(context, original);
        }
    }

    private static final class LauncherSession implements AutoCloseable {
        final MainActivity activity;

        LauncherSession(MainActivity activity) {
            this.activity = activity;
        }

        static LauncherSession launch(Context context) {
            Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
            Instrumentation.ActivityMonitor monitor = instrumentation.addMonitor(MainActivity.class.getName(), null, false);
            try {
                context.startActivity(context.getPackageManager().getLaunchIntentForPackage(context.getPackageName()));
                Activity activity = monitor.waitForActivityWithTimeout(10000);
                assertTrue("Launcher opens MainActivity", activity instanceof MainActivity);
                return new LauncherSession((MainActivity) activity);
            } finally {
                instrumentation.removeMonitor(monitor);
            }
        }

        void onActivity(java.util.function.Consumer<MainActivity> action) {
            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                assertFalse("Launcher-started activity remains alive", activity.isDestroyed());
                action.accept(activity);
            });
        }

        Lifecycle.State getState() {
            return activity.getLifecycle().getCurrentState();
        }

        @Override
        public void close() {
            InstrumentationRegistry.getInstrumentation().runOnMainSync(activity::finishAndRemoveTask);
        }
    }

    private static String evaluate(LauncherSession scenario, String script) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> result = new AtomicReference<>();
        scenario.onActivity(activity -> activity.getBridge().getWebView().evaluateJavascript(script, value -> {
            result.set(value);
            done.countDown();
        }));
        assertTrue("WebView responds", done.await(15, TimeUnit.SECONDS));
        return result.get();
    }

    private static void tap(LauncherSession scenario, String selector) throws Exception {
        // Wait until the prompt's entry animation has stopped moving the target.
        await(scenario, "(() => { const r = document.querySelector('" + selector + "').getBoundingClientRect();" +
            "const key = [r.x, r.y, r.width, r.height].join(); const settled = window.__tapSettlingRect === key;" +
            "window.__tapSettlingRect = key; return settled; })()");
        evaluate(scenario, "delete window.__tapSettlingRect");
        // A real tap reaches whatever the page shows on top at that point.
        String hit = "(() => { const target = document.querySelector('" + selector + "'); const r = target.getBoundingClientRect();" +
            "const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return target.contains(top) ? 'target' :" +
            "top ? top.tagName + '.' + [...top.classList].join('.') : 'nothing'; })()";
        long hitDeadline = SystemClock.uptimeMillis() + 15000;
        String topElement = evaluate(scenario, hit);
        while (!"\"target\"".equals(topElement) && SystemClock.uptimeMillis() < hitDeadline) {
            Thread.sleep(100);
            topElement = evaluate(scenario, hit);
        }
        assertEquals("The page shows " + selector + " on top at its center", "\"target\"", topElement);
        JSONArray bounds = new JSONArray(evaluate(scenario, "(() => { const r = document.querySelector('" + selector + "').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, innerWidth] })()"));
        float[] point = new float[2];
        scenario.onActivity(activity -> {
            int[] location = new int[2];
            activity.getBridge().getWebView().getLocationOnScreen(location);
            double scale = activity.getBridge().getWebView().getWidth() / bounds.optDouble(2);
            point[0] = location[0] + (float) (bounds.optDouble(0) * scale);
            point[1] = location[1] + (float) (bounds.optDouble(1) * scale);
        });
        // The launcher briefly enlarges its taskbar window while it applies a
        // component change, and that window would receive the touch. Tap once
        // the app's window is the topmost one at the point again.
        String cover = topWindowAt(point[0], point[1]);
        long uncoveredDeadline = SystemClock.uptimeMillis() + 15000;
        while (cover != null && SystemClock.uptimeMillis() < uncoveredDeadline) {
            Thread.sleep(100);
            cover = topWindowAt(point[0], point[1]);
        }
        assertNull("Another window covers the tap target " + selector, cover);
        // While the system applies a component change, it can briefly route
        // touches to the activity's input sink instead of its window, which
        // drops them, sometimes only the release after the page saw the press.
        // Tap again only when the page never saw the click.
        evaluate(scenario, "window.__tapReceived = false; document.addEventListener('click'," +
            " () => { window.__tapReceived = true }, { capture: true, once: true })");
        android.app.UiAutomation automation = InstrumentationRegistry.getInstrumentation().getUiAutomation();
        for (int attempt = 0; attempt < 3; attempt++) {
            // A late click may have closed the target in the meantime; tapping its
            // old position again would reach whatever lies beneath it.
            if (attempt > 0 && !"\"target\"".equals(evaluate(scenario,
                "document.querySelector('" + selector + "') ? " + hit + " : 'gone'"))) {
                break;
            }
            // Queue the release right behind the press. Waiting for the press to be
            // handled first can outlast the long-press timeout on a slow emulator,
            // and a long press does not click.
            long down = SystemClock.uptimeMillis();
            for (int action : new int[] {MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP}) {
                MotionEvent event = MotionEvent.obtain(down, action == MotionEvent.ACTION_DOWN ? down : down + 50,
                    action, point[0], point[1], 0);
                event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
                assertTrue("The tap is injected", automation.injectInputEvent(event, action == MotionEvent.ACTION_UP));
                event.recycle();
            }
            long receivedDeadline = SystemClock.uptimeMillis() + 5000;
            while (SystemClock.uptimeMillis() < receivedDeadline) {
                if ("true".equals(evaluate(scenario, "window.__tapReceived"))) return;
                Thread.sleep(100);
            }
        }
        assertEquals("The page receives the tap on " + selector, "true", evaluate(scenario, "window.__tapReceived"));
    }

    /** Returns the title of the topmost window at a screen point unless it belongs to this app. */
    private static String topWindowAt(float x, float y) {
        android.app.UiAutomation automation = InstrumentationRegistry.getInstrumentation().getUiAutomation();
        android.accessibilityservice.AccessibilityServiceInfo info = automation.getServiceInfo();
        if ((info.flags & android.accessibilityservice.AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS) == 0) {
            info.flags |= android.accessibilityservice.AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS;
            automation.setServiceInfo(info);
        }
        android.graphics.Rect bounds = new android.graphics.Rect();
        // getWindows lists windows from the top of the screen down.
        for (android.view.accessibility.AccessibilityWindowInfo window : automation.getWindows()) {
            window.getBoundsInScreen(bounds);
            if (!bounds.contains((int) x, (int) y)) continue;
            android.view.accessibility.AccessibilityNodeInfo root = window.getRoot();
            String owner = root == null ? null : String.valueOf(root.getPackageName());
            return InstrumentationRegistry.getInstrumentation().getTargetContext().getPackageName().equals(owner)
                ? null : window.getTitle() + " (" + owner + ")";
        }
        return null;
    }

    /** Waits for the renderer and dismisses the first-run tutorial, which intercepts taps. */
    private static void awaitApp(LauncherSession scenario) throws Exception {
        await(scenario, "!!document.querySelector('#app')?.__vue_app__");
        TutorialTestHelper.dismissIfPending(scenario.activity.getBridge().getWebView());
    }

    private static void await(LauncherSession scenario, String script) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30);
        do {
            if ("true".equals(evaluate(scenario, script))) return;
            Thread.sleep(100);
        } while (System.nanoTime() < deadline);
        assertEquals(script, "true", evaluate(scenario, script));
    }
}
