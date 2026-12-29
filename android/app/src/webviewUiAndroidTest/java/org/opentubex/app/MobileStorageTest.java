package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.opentubex.app.WebViewTestHelper.await;
import static org.opentubex.app.WebViewTestHelper.evaluate;
import static org.opentubex.app.WebViewTestHelper.webView;
import android.webkit.WebView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class MobileStorageTest {
    @Test
    public void rendererHistorySurvivesWebViewStorageEviction() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebView webView = webView(scenario);
            await(webView, "!!document.querySelector('.app')");
            evaluate(webView, """
                window.__storageTest = null;
                (async () => {
                    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store;
                    const videoId = 'storage-test-video';
                    try {
                        // Saving progress only updates an existing record.
                        await store.dispatch('updateHistory', {
                            videoId, title: 'Storage test', author: 'Storage test', authorId: 'storage-test-channel',
                            lengthSeconds: 100, watchProgress: 12, timeWatched: Date.now(), type: 'video'
                        });
                        await store.dispatch('updateWatchProgress', {videoId,watchProgress:42});
                        // Libraries live in native SQLite, so losing WebView storage must not lose them.
                        await Promise.all((await indexedDB.databases()).map(({name}) => new Promise((resolve, reject) => {
                            const request = indexedDB.deleteDatabase(name);
                            request.onsuccess = resolve;
                            request.onerror = () => reject(request.error);
                        })));
                        window.__storageTest = 'evicted';
                    } catch(error) { window.__storageTest = String(error); }
                })();
                """);
            await(webView, "window.__storageTest !== null");
            assertEquals("\"evicted\"", evaluate(webView, "window.__storageTest"));
            evaluate(webView, "window.__beforeReload = true");
            scenario.onActivity(activity -> webView.reload());
            await(webView, "!window.__beforeReload && " +
                "document.querySelector('#app')?.__vue_app__?.config.globalProperties.$store.getters" +
                ".getHistoryCacheById['storage-test-video']?.watchProgress === 42");
            evaluate(webView, "document.querySelector('#app').__vue_app__.config.globalProperties.$store" +
                ".dispatch('removeFromHistory', 'storage-test-video')");
        }
    }
}
