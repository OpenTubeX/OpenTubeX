package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.opentubex.app.WebViewTestHelper.evaluate;

import android.view.View;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.InputStream;
import java.util.concurrent.atomic.AtomicReference;

@RunWith(AndroidJUnit4.class)
public class PlaybackWebViewTest {
    @Test
    public void playingPageStaysVisibleWhileItsWindowIsHidden() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<SubscriptionRefreshWebView> view = new AtomicReference<>();
            scenario.onActivity(activity -> {
                SubscriptionRefreshWebView webView = (SubscriptionRefreshWebView) activity.getBridge().getWebView();
                view.set(webView);
                webView.loadUrl("about:blank");
            });
            try {
                assertVisibility(view.get(), "visible");
                onMain(() -> view.get().onWindowVisibilityChanged(View.GONE));
                assertVisibility(view.get(), "hidden");
                onMain(() -> SubscriptionRefreshWebView.setPlaybackActive(true));
                assertVisibility(view.get(), "visible");
                onMain(() -> SubscriptionRefreshWebView.setPlaybackActive(false));
                assertVisibility(view.get(), "hidden");
            } finally {
                onMain(() -> {
                    SubscriptionRefreshWebView.setPlaybackActive(false);
                    view.get().onWindowVisibilityChanged(View.VISIBLE);
                });
            }
        }
    }

    @Test
    public void webViewVideoContinuesWhileItsWindowIsHidden() throws Exception {
        byte[] media;
        try (InputStream input = InstrumentationRegistry.getInstrumentation().getContext().getAssets().open("demo.webm")) {
            media = YtDlpFiles.read(input, 1024 * 1024);
        }
        String html = "<video id='video' autoplay src='data:video/webm;base64," +
            android.util.Base64.encodeToString(media, android.util.Base64.NO_WRAP) + "'></video>";
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<SubscriptionRefreshWebView> view = new AtomicReference<>();
            scenario.onActivity(activity -> {
                SubscriptionRefreshWebView webView = (SubscriptionRefreshWebView) activity.getBridge().getWebView();
                view.set(webView);
                webView.getSettings().setMediaPlaybackRequiresUserGesture(false);
                webView.loadDataWithBaseURL("https://playback-test.invalid/", html, "text/html", "UTF-8", null);
            });
            try {
                waitForPlayback(view.get());
                assertEquals("false", evaluate(view.get(), "document.querySelector('video').muted"));
                double before = Double.parseDouble(evaluate(view.get(), "document.querySelector('video').currentTime"));
                onMain(() -> SubscriptionRefreshWebView.setPlaybackActive(true));
                scenario.moveToState(androidx.lifecycle.Lifecycle.State.CREATED);
                assertVisibility(view.get(), "visible");
                Thread.sleep(2000);
                double after = Double.parseDouble(evaluate(view.get(), "document.querySelector('video').currentTime"));
                assertTrue("WebView media continues behind the lock screen", after > before + 1);
            } finally {
                onMain(() -> SubscriptionRefreshWebView.setPlaybackActive(false));
                scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED);
            }
        }
    }

    private static void waitForPlayback(SubscriptionRefreshWebView view) throws Exception {
        long deadline = android.os.SystemClock.uptimeMillis() + 10000;
        while (android.os.SystemClock.uptimeMillis() < deadline) {
            String time = evaluate(view, "document.querySelector('video')?.currentTime || 0");
            if (Double.parseDouble(time) > 0.25) return;
            Thread.sleep(100);
        }
        throw new AssertionError("test video did not start in WebView");
    }

    private static void assertVisibility(SubscriptionRefreshWebView view, String expected) throws Exception {
        assertEquals("\"" + expected + "\"", evaluate(view, "document.visibilityState"));
    }

    private static void onMain(Runnable action) {
        InstrumentationRegistry.getInstrumentation().runOnMainSync(action);
    }
}
