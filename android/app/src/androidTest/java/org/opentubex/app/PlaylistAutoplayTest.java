package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.opentubex.app.WebViewTestHelper.dismissTutorial;
import static org.opentubex.app.WebViewTestHelper.evaluate;
import static org.opentubex.app.WebViewTestHelper.webView;
import static org.opentubex.app.WebViewTestHelper.goOffline;
import static org.opentubex.app.WebViewTestHelper.loadTestVideo;

import android.webkit.WebView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class PlaylistAutoplayTest {
    @Test
    public void closedPhonePlaylistAdvancesAfterVideoEnds() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebView view = webView(scenario);
            await(view, "!!document.querySelector('#app')?.__vue_app__ && !!document.querySelector('.profileTrigger')");
            dismissTutorial(view);
            goOffline(view);
            evaluate(view, """
                (async () => {
                    const { $store: store, $router: router } = document.querySelector('#app').__vue_app__.config.globalProperties;
                    const values = { VideoPlaybackEngine: 'built-in', AutoplayVideos: true,
                        AutoplayPlaylists: true, DefaultInterval: 3, UseSponsorBlock: false,
                        UseReturnYouTubeDislikes: false, CapacitorLayoutMode: 'phone',
                        BackendPreference: 'local', BackendFallback: false, InternetConnectivityChecks: false };
                    for (const [key, value] of Object.entries(values)) store.commit('set' + key, value);
                    window.__playlistRouter = router;
                    await router.push('/userplaylists');
                    await store.dispatch('addPlaylist', {
                        _id: 'autoplay-regression', playlistName: 'Autoplay regression', protected: false,
                        description: '', videos: ['jNQXAC9IVRw', 'abcdefghijk'].map((videoId, i) => ({
                            videoId, playlistItemId: 'autoplay-' + i, title: 'Playlist video ' + (i + 1),
                            author: 'Test', lengthSeconds: 10, type: 'video'
                        }))
                    });
                    await router.push('/watch/jNQXAC9IVRw?playlistId=autoplay-regression&playlistType=user&playlistItemId=autoplay-0');
                })()
                """);
            loadTestVideo(view, "Playlist video 1", 10);
            evaluate(view, "if (!testWatch().autoplayEnabled) testWatch().toggleAutoplay()");
            assertEquals("Playlist autoplay is enabled", "true", evaluate(view, "testWatch().autoplayEnabled"));
            assertEquals("Phone playlist stays closed during playback", "true", evaluate(view,
                "testWatch().phonePanelsEnabled && testWatch().mobilePanel === null"));
            evaluate(view, "window.__playlistVideo = document.querySelector('.ftVideoPlayer video');" +
                "window.__playlistEnded = false; window.__playlistVideo.addEventListener('ended', () => window.__playlistEnded = true);" +
                "window.__playlistCountdownSeen = !!document.querySelector('.autoplayCountdownOverlay');" +
                "new MutationObserver(() => {" +
                "  if (document.querySelector('.autoplayCountdownOverlay')) window.__playlistCountdownSeen = true;" +
                "}).observe(document.body, { childList: true, subtree: true });" +
                "window.__playlistVideo.currentTime = window.__playlistVideo.duration - 0.3; window.__playlistVideo.play()");
            await(view, "window.__playlistEnded");
            await(view, "!!document.querySelector('.autoplayCountdownOverlay') || window.__playlistCountdownSeen === true");
            await(view, "window.__playlistRouter.currentRoute.value.params.id === 'abcdefghijk'");
            assertEquals("Advance preserves playlist identity", "true", evaluate(view,
                "window.__playlistRouter.currentRoute.value.query.playlistItemId === 'autoplay-1'"));
            await(view, "testWatch().videoId === 'abcdefghijk'");
            loadTestVideo(view, "Playlist video 2", 10);
            await(view, "!document.querySelector('.ftVideoPlayer video').paused && document.querySelector('.ftVideoPlayer video').currentTime > 0.1");
            // Closing the activity waits for idle, which a playing video can postpone
            evaluate(view, "document.querySelector('.ftVideoPlayer video').pause()");
        }
    }

    private static void await(WebView view, String condition) throws Exception {
        WebViewTestHelper.await(view, condition, 15000, """
            JSON.stringify({
                route: window.__playlistRouter?.currentRoute?.value?.fullPath ?? null,
                ended: window.__playlistEnded ?? null,
                countdownSeen: window.__playlistCountdownSeen ?? null,
                countdownOverlay: !!document.querySelector('.autoplayCountdownOverlay'),
                watch: window.testWatch?.() ? {
                    videoId: testWatch().videoId,
                    autoplayEnabled: testWatch().autoplayEnabled,
                    autoplayCountdown: testWatch().autoplayCountdown,
                    nextVideo: testWatch().$refs?.watchVideoPlaylist?.nextVideo?.videoId ?? null,
                    preparingVideoLoadGeneration: testWatch().preparingVideoLoadGeneration
                } : null,
                video: document.querySelector('.ftVideoPlayer video') ? {
                    readyState: document.querySelector('.ftVideoPlayer video').readyState,
                    paused: document.querySelector('.ftVideoPlayer video').paused,
                    ended: document.querySelector('.ftVideoPlayer video').ended,
                    currentTime: document.querySelector('.ftVideoPlayer video').currentTime,
                    duration: document.querySelector('.ftVideoPlayer video').duration
                } : null
            })
            """);
    }
}
