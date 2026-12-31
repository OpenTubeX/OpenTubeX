package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.opentubex.app.WebViewTestHelper.evaluate;
import static org.opentubex.app.WebViewTestHelper.webView;

import android.accessibilityservice.AccessibilityService;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.webkit.WebView;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.Arrays;

@RunWith(AndroidJUnit4.class)
public class SubscriptionRefreshUiTest {
    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    private static final String STORE = "document.querySelector('#app').__vue_app__.config.globalProperties.$store";

    /** The app asks for notification access on launch; its dialog would cover the app. */
    @Before
    public void grantNotifications() {
        DeviceTestHelper.grantNotifications();
    }

    @Test
    public void notificationCancellationPostponesScheduledRefreshWithoutLocalOwner() throws Exception {
        checkNotificationCancellationDeadline(false);
    }

    @Test
    public void notificationCancellationPreservesFutureRefreshDeadline() throws Exception {
        checkNotificationCancellationDeadline(true);
    }

    private void checkNotificationCancellationDeadline(boolean futureDeadline) throws Exception {
        String token = "scheduled-notification-cancel-ui-test";
        assertTrue(SubscriptionRefreshCoordinator.begin(token));
        SubscriptionRefreshCoordinator.update(token, "videos", 42);
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebView view = webView(scenario);
            await(view, "!!document.querySelector('.app') && " + STORE + ".getters.getSubscriptionCacheReady && " +
                STORE + ".getters.getSubscriptionFeedRefreshProgress === 42");
            evaluate(view, """
                const store = %s;
                window.__cancelDeadlineKey = 'opentubex.subscriptionAutoRefresh.deadline.' +
                    encodeURIComponent(store.getters.getActiveProfile._id) + '/videos';
                store.commit('setHideSubscriptionsVideos', false);
                store.commit('setSubscriptionFeedAutoRefreshInterval', '60000');
                """.replace("%s", STORE));
            // Let setting watchers finish before setting the cancellation deadline.
            await(view, STORE + ".getters.getSubscriptionRefreshTimestamps.videos.next > Date.now()");
            evaluate(view, "window.__cancelStarted = Date.now(); window.__cancelExpectedDeadline = Date.now() + " +
                (futureDeadline ? "120000" : "-1000") + "; localStorage.setItem(window.__cancelDeadlineKey, String(window.__cancelExpectedDeadline))");
            // ActivityScenario.moveToState waits for UI idle, which an animated
            // progress toast need not reach on older WebViews. Use the OS flow.
            assertTrue(InstrumentationRegistry.getInstrumentation().getUiAutomation()
                .performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME));
            awaitVisibility(false);
            Notification notification = SubscriptionRefreshNotification.build(
                context, token, "Refreshing subscriptions", "Cancel", 42);
            context.getSystemService(NotificationManager.class).notify(SubscriptionRefreshNotification.NOTIFICATION_ID, notification);
            notification.actions[0].actionIntent.send();
            context.startActivity(new Intent(context, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP));
            awaitVisibility(true);
            await(view, "Number(localStorage.getItem(window.__cancelDeadlineKey)) " +
                (futureDeadline ? "=== window.__cancelExpectedDeadline" : ">= window.__cancelStarted + 60000"));
            assertTrue("notification cancels the scheduled native owner", SubscriptionRefreshCoordinator.isCancelled(token));
            SubscriptionRefreshCoordinator.finish(token);
            evaluate(view, "document.dispatchEvent(new Event('visibilitychange'))");
            await(view, "!" + STORE + ".getters.getSubscriptionFeedRefreshInProgress && " +
                STORE + ".getters.getSubscriptionRefreshTimestamps.videos.next > Date.now()");
            assertFalse("foreground reconciliation must not restart cancelled work", SubscriptionRefreshCoordinator.isActive());
        } finally {
            SubscriptionRefreshCoordinator.finish(token);
        }
    }

    @Test
    public void externalRendererProgressLimitsCacheReloadsAndFlushesOnCompletion() throws Exception {
        String token = "retained-ui-throttle-test";
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebView view = webView(scenario);
            // After the snapshot it starts with, the app loads the whole cache, which must not count as a reload.
            await(view, "!!document.querySelector('.app') && " + STORE + ".getters.getSubscriptionCacheReady && !" + STORE + ".getters.getSubscriptionCachePartial");
            evaluate(view, """
                window.__refreshReloadTimes = [];
                window.__stopRefreshReloadCount = %s.subscribeAction(action => {
                    if (action.type === 'grabAllSubscriptions') window.__refreshReloadTimes.push(performance.now());
                });
                """.replace("%s", STORE));
            try {
                // Native ownership belongs to another renderer, not this WebView's plugin.
                assertTrue(SubscriptionRefreshWorker.start(context, token, "Refreshing subscriptions", "Cancel"));
                SubscriptionRefreshCoordinator.update(token, "videos", 0);
                evaluate(view, "document.dispatchEvent(new Event('visibilitychange'))");
                await(view, "window.__refreshReloadTimes.length === 1");
                for (int progress = 1; progress <= 12; progress++) {
                    SubscriptionRefreshCoordinator.setProgress(token, progress);
                    await(view, STORE + ".getters.getSubscriptionFeedRefreshProgress === " + progress);
                }
                assertEquals("cache reloads are spaced five seconds apart: " + evaluate(view, "JSON.stringify(window.__refreshReloadTimes)"), "true", evaluate(view,
                    "window.__refreshReloadTimes.slice(1).every((time, index) => time - window.__refreshReloadTimes[index] >= 5000)"));
                int reloads = Integer.parseInt(evaluate(view, "window.__refreshReloadTimes.length"));
                assertTrue("long refresh still imports intermediate cache writes", reloads >= 2);
                SubscriptionRefreshWorker.finish(context, token);
                await(view, "!" + STORE + ".getters.getSubscriptionFeedRefreshInProgress && window.__refreshReloadTimes.length === " + (reloads + 1));
                android.util.Log.i("RefreshUiTest", "12 live progress updates, " + reloads + " cache reloads plus one completion reload");
            } finally {
                SubscriptionRefreshWorker.finish(context, token);
                evaluate(view, "window.__stopRefreshReloadCount?.()");
            }
        }
    }

    @Test
    public void reopenedUiFollowsNativeRefreshAndImportsVideosBeforeCompletion() throws Exception {
        String token = "scheduled-ui-test";
        String channelId = "UC-refresh-ui-test";
        assertTrue(SubscriptionRefreshCoordinator.begin(token));
        SubscriptionRefreshCoordinator.update(token, "videos", 42);
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebView view = webView(scenario);
            await(view, "!!document.querySelector('.app') && " + STORE + ".getters.getSubscriptionCacheReady");
            await(view, STORE + ".getters.getSubscriptionFeedRefreshInProgress && " +
                STORE + ".getters.getSubscriptionFeedRefreshProgress === 42");
            assertFalse("no refresh notification in the app", Arrays.stream(
                context.getSystemService(NotificationManager.class).getActiveNotifications())
                .anyMatch(notification -> notification.getId() == SubscriptionRefreshNotification.NOTIFICATION_ID));
            evaluate(view, """
                window.__refreshUiReady = false;
                (async () => {
                    const store = %s;
                    const profile = JSON.parse(JSON.stringify(store.getters.profileById('allChannels')));
                    await store.dispatch('updateProfile', {
                        ...profile,
                        subscriptions: [...profile.subscriptions,
                            { id: 'UC-refresh-ui-test', name: 'Refresh test channel', thumbnail: '' }]
                    });
                    await store.dispatch('updateActiveProfile', 'allChannels');
                    document.querySelector('.tutorialSkip button')?.click();
                    await document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/subscriptions?tab=videos');
                    window.__refreshUiReady = true;
                })();
                """.replace("%s", STORE));
            await(view, "window.__refreshUiReady");
            JSONObject video = new JSONObject()
                .put("videoId", "refresh-ui-video")
                .put("title", "New video received during background refresh")
                .put("author", "Refresh test channel")
                .put("authorId", channelId)
                .put("published", System.currentTimeMillis())
                .put("lengthSeconds", 120)
                .put("viewCount", 100)
                .put("type", "video");
            SubscriptionRefreshResultStore.writeChannel(context, "allChannels", "videos", new SubscriptionRefreshResultStore.ChannelPayload(channelId,
                new JSONObject().put("backgroundFormat", "entries").put("entries", new JSONArray().put(video))),
                System.currentTimeMillis());
            SubscriptionRefreshCoordinator.setProgress(token, 73);
            await(view, STORE + ".getters.getSubscriptionFeedRefreshProgress === 73 && " +
                STORE + ".getters.getVideoCache['UC-refresh-ui-test']?.videos[0]?.videoId === 'refresh-ui-video'");
            assertTrue("video arrives while the original worker still owns refresh", SubscriptionRefreshCoordinator.isCurrent(token));
            await(view, "document.body.innerText.includes('New video received during background refresh')");
            evaluate(view, "document.querySelector('.refreshButton button').click()");
            long cancellationDeadline = android.os.SystemClock.elapsedRealtime() + 5000;
            while (!SubscriptionRefreshCoordinator.isCancelled(token) &&
                android.os.SystemClock.elapsedRealtime() < cancellationDeadline) Thread.sleep(50);
            assertTrue("the in-app Cancel action reaches the native worker", SubscriptionRefreshCoordinator.isCancelled(token));
            SubscriptionRefreshCoordinator.finish(token);
            await(view, "!" + STORE + ".getters.getSubscriptionFeedRefreshInProgress");
            assertEquals("0", evaluate(view, STORE + ".getters.getSubscriptionFeedRefreshProgress"));
        } finally {
            SubscriptionRefreshCoordinator.finish(token);
        }
    }

    private static void awaitVisibility(boolean visible) throws Exception {
        long deadline = android.os.SystemClock.elapsedRealtime() + 15000;
        while (AppVisibility.isVisible() != visible && android.os.SystemClock.elapsedRealtime() < deadline) {
            Thread.sleep(50);
        }
        assertEquals("app visibility follows the OS action", visible, AppVisibility.isVisible());
    }

    private static void await(WebView view, String expression) throws Exception {
        WebViewTestHelper.await(view, "Boolean(" + expression + ")", 15000, "JSON.stringify({text: document.body.innerText.slice(0, 1500), feed: " + STORE + ".getters.getSubscriptionVideosFeed.videos, group: " + STORE + ".getters.getActiveSubscriptionGroup, profile: " + STORE + ".getters.getActiveProfile, hidden: document.hidden})");
    }
}
