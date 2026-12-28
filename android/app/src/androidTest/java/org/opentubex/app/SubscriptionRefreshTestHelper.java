package org.opentubex.app;

import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.app.NotificationManager;
import android.content.Context;
import android.os.SystemClock;

import androidx.test.platform.app.InstrumentationRegistry;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

import java.util.Arrays;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;

/** Calls the refresh plugin of an activity like the page does. */
final class SubscriptionRefreshTestHelper {
    private SubscriptionRefreshTestHelper() {}

    static SubscriptionRefreshPlugin plugin(MainActivity activity) {
        return (SubscriptionRefreshPlugin) AppBridge.of(activity).getPlugin("SubscriptionRefresh").getInstance();
    }

    static void beginBatch(SubscriptionRefreshPlugin plugin) {
        AtomicReference<JSObject> result = new AtomicReference<>();
        plugin.beginBatch(new PluginCall(null, "SubscriptionRefresh", "test", "beginBatch", new JSObject()) {
            @Override public void resolve(JSObject response) { result.set(response); }
        });
        assertTrue("batch acquired", result.get().getBool("acquired"));
    }

    static void finishFeed(SubscriptionRefreshPlugin plugin, String token) {
        JSObject data = new JSObject();
        data.put("token", token);
        plugin.finish(emptyCall("finish", data));
    }

    static PluginCall emptyCall(String method, JSObject data) {
        return new PluginCall(null, "SubscriptionRefresh", "test", method, data) {
            @Override public void resolve() {}
        };
    }

    static JSObject start(SubscriptionRefreshPlugin plugin) {
        AtomicReference<JSObject> result = new AtomicReference<>();
        JSObject data = new JSObject();
        data.put("title", "Refreshing subscription videos");
        data.put("tab", "videos");
        data.put("cancelLabel", "Cancel refresh");
        plugin.start(new PluginCall(null, "SubscriptionRefresh", "test", "start", data) {
            @Override
            public void resolve(JSObject response) {
                result.set(response);
            }
        });
        assertNotNull(result.get());
        return result.get();
    }

    static boolean hasRefreshNotification() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        return Arrays.stream(context.getSystemService(NotificationManager.class).getActiveNotifications())
            .anyMatch(notification -> notification.getId() == SubscriptionRefreshNotification.NOTIFICATION_ID);
    }

    static void await(String message, BooleanSupplier condition) throws Exception {
        await(message, condition, null);
    }

    /** @param diagnostics adds what it reports to the failure message */
    static void await(String message, BooleanSupplier condition, Supplier<String> diagnostics) throws Exception {
        long deadline = SystemClock.elapsedRealtime() + 10000;
        // Check once per turn: a condition can hold only between two starts of the service.
        while (!condition.getAsBoolean()) {
            if (SystemClock.elapsedRealtime() >= deadline) {
                fail(diagnostics == null ? message : message + "\n" + diagnostics.get());
            }
            Thread.sleep(50);
        }
    }
}
