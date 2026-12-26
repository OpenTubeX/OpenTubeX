package org.opentubex.app;

import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.WebResourceResponse;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.platform.app.InstrumentationRegistry;
import java.lang.reflect.Field;
import java.util.Collections;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import static org.junit.Assert.*;

public class YouTubeSessionActivityTest {
    private ActivityScenario<YouTubeSessionActivity> launch() {
        Intent intent = new Intent(InstrumentationRegistry.getInstrumentation().getTargetContext(), YouTubeSessionActivity.class)
            .putExtra("saveLabel", "Save").putExtra("hint", "Test session").putExtra("errorLabel", "Unable to save");
        return ActivityScenario.launch(intent);
    }

    private static Field field(String name) {
        try {
            Field field = YouTubeSessionActivity.class.getDeclaredField(name);
            field.setAccessible(true);
            return field;
        } catch (Exception error) { throw new AssertionError(error); }
    }

    @Test public void savingSurvivesSavedStateAndOrientationDoesNotRecreateBrowser() {
        try (ActivityScenario<YouTubeSessionActivity> scenario = launch()) {
            scenario.onActivity(activity -> {
                try {
                    ((WebView) field("browser").get(activity)).stopLoading();
                    field("saving").setBoolean(activity, true);
                    Bundle state = new Bundle();
                    activity.onSaveInstanceState(state);
                    assertTrue("Pending export must survive process recreation", state.getBoolean("saving"));
                    ActivityInfo info = activity.getPackageManager().getActivityInfo(activity.getComponentName(), 0);
                    assertEquals(ActivityInfo.CONFIG_ORIENTATION | ActivityInfo.CONFIG_SCREEN_SIZE,
                        info.configChanges & (ActivityInfo.CONFIG_ORIENTATION | ActivityInfo.CONFIG_SCREEN_SIZE));
                } catch (Exception error) { throw new AssertionError(error); }
            });
        }
    }

    @Test public void failedMainFrameSaveResetsPendingStateButSubresourceFailureDoesNot() {
        try (ActivityScenario<YouTubeSessionActivity> scenario = launch()) {
            scenario.onActivity(activity -> {
                try {
                    WebView browser = (WebView) field("browser").get(activity);
                    browser.stopLoading();
                    field("saving").setBoolean(activity, true);
                    WebResourceResponse error = new WebResourceResponse("text/plain", "UTF-8", 502, "Bad Gateway", Collections.emptyMap(), null);
                    browser.getWebViewClient().onReceivedHttpError(browser, request(false), error);
                    assertTrue(field("saving").getBoolean(activity));
                    browser.getWebViewClient().onReceivedHttpError(browser, request(true), error);
                    assertFalse("A failed export must be retryable", field("saving").getBoolean(activity));
                } catch (Exception error) { throw new AssertionError(error); }
            });
        }
    }

    private static WebResourceRequest request(boolean mainFrame) {
        return new WebResourceRequest() {
            @Override public Uri getUrl() { return Uri.parse("https://www.youtube.com/robots.txt"); }
            @Override public boolean isForMainFrame() { return mainFrame; }
            @Override public boolean isRedirect() { return false; }
            @Override public boolean hasGesture() { return false; }
            @Override public String getMethod() { return "GET"; }
            @Override public Map<String, String> getRequestHeaders() { return Collections.emptyMap(); }
        };
    }

    @Test public void redirectAwayFromExportPageResetsPendingSaveWithoutExporting() {
        try (ActivityScenario<YouTubeSessionActivity> scenario = launch()) {
            scenario.onActivity(activity -> {
                try {
                    WebView browser = (WebView) field("browser").get(activity);
                    browser.stopLoading();
                    field("saving").setBoolean(activity, true);
                    WebView redirected = new WebView(activity) {
                        @Override public String getUrl() { return "https://accounts.google.com/ServiceLogin"; }
                    };
                    try { browser.getWebViewClient().onPageFinished(redirected, redirected.getUrl()); }
                    finally { redirected.destroy(); }
                    assertFalse("A redirect must not leave export pending", field("saving").getBoolean(activity));
                } catch (Exception error) { throw new AssertionError(error); }
            });
        }
    }

    /**
     * The sign-in stays out of the store where BotGuard runs on youtube.com,
     * and ends with the browser, like a private window.
     */
    @Test public void signInStaysOutOfSharedCookiesAndEndsWithTheBrowser() {
        String youtube = "https://www.youtube.com";
        AtomicReference<CookieManager> session = new AtomicReference<>();
        try (ActivityScenario<YouTubeSessionActivity> scenario = launch()) {
            scenario.onActivity(activity -> {
                try {
                    ((WebView) field("browser").get(activity)).stopLoading();
                    CookieManager cookies = (CookieManager) field("cookies").get(activity);
                    session.set(cookies);
                    cookies.setCookie(youtube, "SID=signed-in; Secure; Path=/; Max-Age=3600");
                    cookies.flush();
                    assertTrue(String.valueOf(cookies.getCookie(youtube)).contains("SID=signed-in"));
                    if (YouTubeSessionProfile.isSupported()) {
                        assertNotSame(CookieManager.getInstance(), cookies);
                        assertFalse("BotGuard's store must not see the sign-in",
                            String.valueOf(CookieManager.getInstance().getCookie(youtube)).contains("SID=signed-in"));
                    }
                } catch (Exception error) { throw new AssertionError(error); }
            });
            scenario.onActivity(android.app.Activity::finish);
            awaitDestroyed(scenario);
        }
        // Removing cookies finishes asynchronously
        long deadline = System.currentTimeMillis() + 10_000;
        AtomicReference<String> remaining = new AtomicReference<>();
        do {
            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> remaining.set(session.get().getCookie(youtube)));
            if (!String.valueOf(remaining.get()).contains("SID=signed-in")) break;
            android.os.SystemClock.sleep(100);
        } while (System.currentTimeMillis() < deadline);
        assertFalse("The sign-in must not outlive the session browser", String.valueOf(remaining.get()).contains("SID=signed-in"));
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> assertFalse("BotGuard's store must not keep the sign-in",
            String.valueOf(CookieManager.getInstance().getCookie(youtube)).contains("SID=signed-in")));
        // A cleanup that hasn't landed yet when the browser opens again
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            session.get().setCookie(youtube, "SID=signed-in; Secure; Path=/; Max-Age=3600");
            session.get().flush();
        });
        try (ActivityScenario<YouTubeSessionActivity> scenario = launch()) {
            scenario.onActivity(activity -> {
                try {
                    CookieManager cookies = (CookieManager) field("cookies").get(activity);
                    assertFalse("A new session must start signed out",
                        String.valueOf(cookies.getCookie(youtube)).contains("SID=signed-in"));
                } catch (Exception error) { throw new AssertionError(error); }
            });
        }
    }

    private static void awaitDestroyed(ActivityScenario<?> scenario) {
        long deadline = System.currentTimeMillis() + 10_000;
        while (scenario.getState() != Lifecycle.State.DESTROYED) {
            if (System.currentTimeMillis() > deadline) throw new AssertionError("The session browser did not close");
            InstrumentationRegistry.getInstrumentation().waitForIdleSync();
        }
    }
}
