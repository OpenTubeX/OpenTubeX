package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.opentubex.app.WebViewTestHelper.evaluate;

import android.webkit.WebView;
import android.os.PowerManager;
import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.nio.file.Files;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONObject;
import org.junit.Test;

public class OfflineAudioPlaybackTest {
    @Test public void downloadedMp3KeepsItsAudioContextAcrossActivityTransitions() throws Exception {
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        var context = instrumentation.getTargetContext();
        // Startup subscription refresh may request notifications. Settle that
        // permission before checking the activity's background lifecycle.
        DeviceTestHelper.grantNotifications();
        File media = new File(context.getCacheDir(), "offline-audio-regression.mp3");
        String videoId = "audio" + java.util.UUID.randomUUID().toString().substring(0, 6);
        try (var input = instrumentation.getContext().getAssets().open("demo-audio.mp3")) {
            Files.copy(input, media.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        }
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<WebView> reference = new AtomicReference<>();
            scenario.onActivity(activity -> {
                reference.set(activity.getBridge().getWebView());
                reference.get().getSettings().setMediaPlaybackRequiresUserGesture(false);
            });
            WebView view = reference.get();
            await(view, "!!document.querySelector('#app')?.__vue_app__?.config.globalProperties.$store && !!document.querySelector('.topNav')");
            evaluate(view, String.format("""
                (() => {
                    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store;
                    const videoId = %s;
                    store.commit('setMusicVisualizer', true);
                    store.commit('setContinuePlaybackWhenScreenIsLocked', true);
                    store.commit('setAutoplayVideos', true);
                    store.commit('setReducedMotion', 'off');
                    window.__offlineAudioContexts = [];
                    // Autoplay can finish the 4-second file before a slow emulator runs the next
                    // evaluation, and replaying an ended file rebuilds the visualizer's graph.
                    window.__offlineAudioProgress = 0;
                    document.addEventListener('play', event => { event.target.loop = true; }, true);
                    document.addEventListener('timeupdate', () => window.__offlineAudioProgress++, true);
                    const OriginalAudioContext = window.AudioContext;
                    window.AudioContext = class extends OriginalAudioContext {
                        constructor(...args) {
                            super(...args);
                            window.__offlineAudioContexts.push(this);
                        }
                    };
                    store.commit('upsertYtDlpDownload', {
                        id: 943943, videoId, status: 'completed', mode: 'audio',
                        title: 'Offline MP3 regression',
                        files: [{videoId, path: %s, extension: 'mp3', duration: 4}],
                    });
                    document.querySelector('#app').__vue_app__.config.globalProperties.$router.push({
                        path: '/watch/' + videoId, query: {downloadId: '943943'},
                    });
                })()
                """, JSONObject.quote(videoId), JSONObject.quote(media.getAbsolutePath())));
            // A failure in here must not hide one of the test, which finally would.
            try (AutoCloseable cleanup = () -> leaveWatchPage(scenario, view)) {
                await(view, "!!document.querySelector('video')");
                evaluate(view, "document.querySelector('video').play(); true");
                await(view, "document.querySelector('video').currentTime > 0.25 && window.__offlineAudioContexts.length > 0");
                assertEquals("\"running\"", evaluate(view, "window.__offlineAudioContexts[0].state"));
                for (int cycle = 0; cycle < 3; cycle++) {
                    int before = Integer.parseInt(evaluate(view, "window.__offlineAudioProgress"));
                    scenario.moveToState(Lifecycle.State.CREATED);
                    Thread.sleep(1000);
                    assertEquals("Visualizer must not suspend audio during background playback",
                        "\"running\"", evaluate(view, "window.__offlineAudioContexts[0].state"));
                    assertEquals("false", evaluate(view, "document.querySelector('video').paused"));
                    assertTrue("Playback advances while the activity is hidden",
                        Integer.parseInt(evaluate(view, "window.__offlineAudioProgress")) > before + 1);
                    scenario.moveToState(Lifecycle.State.RESUMED);
                    Thread.sleep(1000);
                    assertEquals("\"running\"", evaluate(view, "window.__offlineAudioContexts[0].state"));
                }
                int beforeLocked = Integer.parseInt(evaluate(view, "window.__offlineAudioProgress"));
                FailureDiagnostics.shell("input keyevent KEYCODE_SLEEP");
                Thread.sleep(1000);
                assertTrue("Screen is locked", !context.getSystemService(PowerManager.class).isInteractive());
                assertEquals("Visualizer keeps its audio graph running behind the lock screen",
                    "\"running\"", evaluate(view, "window.__offlineAudioContexts[0].state"));
                assertEquals("false", evaluate(view, "document.querySelector('video').paused"));
                assertTrue("Playback advances while the screen is locked",
                    Integer.parseInt(evaluate(view, "window.__offlineAudioProgress")) > beforeLocked + 1);
                evaluate(view, """
                    (() => {
                        const context = window.__offlineAudioContexts[0];
                        const suspend = context.suspend.bind(context);
                        const pending = new Promise(resolve => window.__offlineAudioFinishSuspension = () => {
                            context.suspend = suspend;
                            resolve();
                        });
                        context.suspend = () => {
                            window.__offlineAudioSuspensionRequested = true;
                            return pending.then(suspend).then(() => window.__offlineAudioSuspensionFinished = true);
                        };
                        document.querySelector('video').pause();
                    })()
                    """);
                await(view, "document.querySelector('video').paused && window.__offlineAudioSuspensionRequested");
                evaluate(view, "document.querySelector('video').play(); true");
                await(view, "!document.querySelector('video').paused");
                evaluate(view, "window.__offlineAudioFinishSuspension(); true");
                await(view, "window.__offlineAudioSuspensionFinished && window.__offlineAudioContexts[0].state === 'running'");
                evaluate(view, "document.querySelector('video').pause(); true");
                await(view, "document.querySelector('video').paused && window.__offlineAudioContexts[0].state === 'suspended'");
                evaluate(view, """
                    (() => {
                        const context = window.__offlineAudioContexts[0];
                        const resume = context.resume.bind(context);
                        const pending = new Promise(resolve => window.__offlineAudioFinishResume = () => {
                            context.resume = resume;
                            resolve();
                        });
                        context.resume = () => {
                            window.__offlineAudioResumeRequested = true;
                            return pending.then(resume).then(() => window.__offlineAudioResumeFinished = true);
                        };
                        document.querySelector('video').play();
                    })()
                    """);
                await(view, "window.__offlineAudioResumeRequested");
                evaluate(view, "document.querySelector('video').pause(); true");
                await(view, "document.querySelector('video').paused");
                evaluate(view, "window.__offlineAudioFinishResume(); true");
                await(view, "window.__offlineAudioResumeFinished && window.__offlineAudioContexts[0].state === 'suspended'");
                evaluate(view, "document.querySelector('video').play(); true");
                await(view, "!document.querySelector('video').paused && window.__offlineAudioContexts[0].state === 'running'");
                assertTrue("Screen remains locked during pause/resume", !context.getSystemService(PowerManager.class).isInteractive());
                FailureDiagnostics.shell("input keyevent KEYCODE_WAKEUP");
                FailureDiagnostics.shell("wm dismiss-keyguard");
                scenario.moveToState(Lifecycle.State.RESUMED);
                await(view, "window.__offlineAudioContexts[0].state === 'running'");
            }
        } finally {
            media.delete();
        }
    }

    private static void leaveWatchPage(ActivityScenario<MainActivity> scenario, WebView view) throws Exception {
        FailureDiagnostics.shell("input keyevent KEYCODE_WAKEUP");
        FailureDiagnostics.shell("wm dismiss-keyguard");
        scenario.moveToState(Lifecycle.State.RESUMED);
        evaluate(view, """
            (() => {
                document.querySelector('video')?.pause();
                const app = document.querySelector('#app').__vue_app__.config.globalProperties;
                app.$router.push('/subscriptions');
            })()
            """);
        await(view, "document.querySelector('#app').__vue_app__.config.globalProperties.$store.getters.getActiveTab?.route.path === '/subscriptions'");
        // Closing the scenario moves focus away from the app. A WebView frame waits
        // for a busy renderer, and on a slow emulator tearing down the watch page
        // can keep it busy long enough for the focus change to time out as an ANR.
        // WebView can leave a page that no longer changes without an idle period, so
        // the callbacks have a timeout, which a busy renderer delays just the same.
        evaluate(view, """
            (async () => {
                window.__offlineAudioSettling = [];
                for (let round = 0; round < 2; round++) {
                    await new Promise(resolve => requestAnimationFrame(resolve));
                    window.__offlineAudioSettling.push('frame');
                    await new Promise(resolve => requestIdleCallback(resolve, { timeout: 1000 }));
                    window.__offlineAudioSettling.push('idle');
                }
            })()
            """);
        await(view, "window.__offlineAudioSettling.length === 4");
    }

    private static void await(WebView view, String condition) throws Exception {
        WebViewTestHelper.await(view, condition, 30000, "JSON.stringify({text:document.body.innerText.slice(-1000),time:document.querySelector('video')?.currentTime,error:document.querySelector('video')?.error?.message,contexts:window.__offlineAudioContexts?.map(c => c.state),visibility:document.visibilityState,settling:window.__offlineAudioSettling})");
    }
}
