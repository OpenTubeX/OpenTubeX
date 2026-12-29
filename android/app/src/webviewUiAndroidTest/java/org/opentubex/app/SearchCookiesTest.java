package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.opentubex.app.WebViewTestHelper.dismissTutorial;
import static org.opentubex.app.WebViewTestHelper.evaluate;
import static org.opentubex.app.WebViewTestHelper.webView;

import android.webkit.WebView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import org.json.JSONArray;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class SearchCookiesTest {
    private static final String STORE = "document.querySelector('#app').__vue_app__.config.globalProperties.$store";

    @Test public void savedSessionEnablesAgeGateAndEmptySearchRetries() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebView view = webView(scenario);
            await(view, "!!document.querySelector('.app')");
            await(view, STORE + ".getters.getActiveTab?.loadState === 'loaded'");
            dismissTutorial(view);
            evaluate(view, """
                (async () => {
                    const app = document.querySelector('#app').__vue_app__;
                    const store = app.config.globalProperties.$store;
                    const values = { CurrentLocale: 'en-US', CapacitorLayoutMode: 'phone',
                        BackendPreference: 'local', BackendFallback: false, ShowFamilyFriendlyOnly: false,
                        YtDlpPlaybackAuthMode: 'file', YtDlpPlaybackCookiesPath: '' };
                    for (const [key, value] of Object.entries(values)) store.commit('set' + key, value);
                    await store.dispatch('triggerCurrentLocaleSideEffects', 'en-US');
                    window.__searchCookieRouter = app.config.globalProperties.$router;
                    window.__searchCookieNative = Capacitor.nativePromise;
                    window.__searchCookieRequests = [];
                    window.__searchCookieEmpty = false;
                    Capacitor.nativePromise = function(plugin, method, options, ...rest) {
                        if (plugin === 'AndroidHttp' && method === 'request' && options.url.includes('/youtubei/v1/search')) {
                            window.__searchCookieParams = JSON.parse(options.data).params;
                            return Promise.resolve({ status: 200, headers: {}, url: options.url, data: {
                                contents: { twoColumnSearchResultsRenderer: { primaryContents: { sectionListRenderer: {
                                    contents: [{ itemSectionRenderer: { contents: window.__searchCookieEmpty ? [] : [{
                                        backgroundPromoRenderer: { title: { simpleText: 'Confirm your age' },
                                            bodyText: { simpleText: 'These results may be inappropriate for some users.' },
                                            ctaButton: { buttonRenderer: { navigationEndpoint: { signInEndpoint: {} } } } }
                                    }] } }]
                                } } } }
                            } });
                        }
                        if (plugin === 'YtDlp' && method === 'extract') {
                            window.__searchCookieRequests.push(options);
                            if (new URL(options.args.at(-1)).pathname === '/playlist') {
                                return Promise.resolve({ stdout: JSON.stringify({ playlist_count: 10,
                                    thumbnails: [{ url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQSTkBAAHQAUHAZ3dkAAAAAElFTkSuQmCC' }],
                                    entries: [{ id: 'dQw4w9WgXcQ' }] }) });
                            }
                            return new Promise((resolve, reject) => {
                                window.__searchCookieResolve = resolve;
                                window.__searchCookieReject = reject;
                            });
                        }
                        return window.__searchCookieNative.call(this, plugin, method, options, ...rest);
                    };
                    await window.__searchCookieRouter.push('/history');
                    await window.__searchCookieRouter.push('/search/age%20restricted%20search?type=video');
                })()
                """);
            await(view, "document.querySelector('.searchNotice h3')?.textContent === 'Confirm your age'");
            await(view, "document.querySelector('.searchNotice')?.textContent.includes('Configure')");
            assertEquals("No retry without cookies", "false", evaluate(view, "!!document.querySelector('.searchRetryActions button')"));
            evaluate(view, STORE + ".commit('setYtDlpPlaybackCookiesPath', '/private/yt-dlp-cookies.txt')");
            await(view, "!!document.querySelector('.searchRetryActions button')");
            evaluate(view, STORE + ".commit('setShowFamilyFriendlyOnly', true)");
            await(view, "!document.querySelector('.searchRetryActions button')");
            evaluate(view, STORE + ".commit('setShowFamilyFriendlyOnly', false)");
            await(view, "!!document.querySelector('.searchRetryActions button')");
            evaluate(view, "document.querySelector('.searchRetryActions button').click()");
            await(view, "document.querySelector('.searchRetryActions button')?.disabled && !!window.__searchCookieResolve");
            assertEquals("The native extraction receives the saved session and encoded filters", "true", evaluate(view, """
                (() => {
                    const request = window.__searchCookieRequests[0];
                    const args = request.args;
                    const url = new URL(args.at(-1));
                    return request.cookies === '/private/yt-dlp-cookies.txt' &&
                        args[args.indexOf('--playlist-start') + 1] === '1' &&
                        url.searchParams.get('search_query') === 'age restricted search' &&
                        url.searchParams.get('sp') === decodeURIComponent(window.__searchCookieParams);
                })()
                """));
            JSONArray args = new JSONArray(evaluate(view, "window.__searchCookieRequests[0].args"));
            assertEquals("Search options pass native validation", args.toString(),
                new JSONArray(YtDlpArguments.validate(args)).toString());
            evaluate(view, "window.__searchCookieReject(new Error('Fixture search failure'))");
            await(view, "!!document.querySelector('[role=alert]') && !document.querySelector('.searchRetryActions button').disabled");
            evaluate(view, "document.querySelector('.searchRetryActions button').click()");
            await(view, "window.__searchCookieRequests.length === 2");
            evaluate(view, "window.__searchCookieResolve({ stdout: JSON.stringify({ entries: [{ id: 'dQw4w9WgXcQ', title: 'Recovered cookie search result' }, { id: 'PLfixture', ie_key: 'YoutubeTab', title: 'Recovered playlist' }] }) })");
            await(view, "!!document.querySelector('.ft-list-item') && !document.querySelector('.searchRetryActions button') && !document.querySelector('.searchNotice')");
            await(view, "[...document.querySelectorAll('.ft-list-item')].some(card => card.textContent.includes('Recovered playlist') && card.querySelector('.videoCountContainer .inner')?.textContent.trim() === '10' && card.querySelector('.thumbnailImage')?.naturalWidth > 0)");
            JSONArray playlistArgs = new JSONArray(evaluate(view, "window.__searchCookieRequests[2].args"));
            assertEquals("Playlist options pass native validation", playlistArgs.toString(),
                new JSONArray(YtDlpArguments.validate(playlistArgs)).toString());
            assertEquals("Playlist metadata uses the saved session", "true", evaluate(view,
                "window.__searchCookieRequests[2].cookies === '/private/yt-dlp-cookies.txt'"));
            assertEquals("Playlist metadata has a native deadline", "true", evaluate(view,
                "window.__searchCookieRequests[2].timeoutMs > 0 && window.__searchCookieRequests[2].timeoutMs <= 10000"));
            assertEquals("Recovered results stay out of the shared search cache", "false", evaluate(view,
                STORE + ".getters.getSessionSearchHistory.some(entry => entry.data.some(result => result.title === 'Recovered cookie search result'))"));
            evaluate(view, "window.__searchCookieEmpty = true; window.__searchCookieRouter.push('/search/empty%20search')");
            await(view, "!!document.querySelector('.searchStatus .statusMessageDescription') && !!document.querySelector('.searchStatus .statusMessageActions button')");
            evaluate(view, "document.querySelector('.searchStatus .statusMessageActions button').click()");
            await(view, "window.__searchCookieRequests.length === 4");
            evaluate(view, "window.__searchCookieResolve({ stdout: JSON.stringify({ entries: [] }) })");
            await(view, "!!document.querySelector('[role=alert]') && !document.querySelector('.searchRetryActions button').disabled");
        }
    }

    private static void await(WebView view, String condition) throws Exception {
        WebViewTestHelper.await(view, condition, 15000,
            "document.querySelector('.searchNotice')?.textContent + '; retry: ' + document.querySelector('.searchRetryActions button')?.textContent");
    }
}
