package org.opentubex.app;

import android.Manifest;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.MotionEvent;

import androidx.test.platform.app.InstrumentationRegistry;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.util.concurrent.TimeUnit;

/** Touches, permissions and the network for the tests of either interface. */
final class DeviceTestHelper {
    private DeviceTestHelper() {}

    /** One finger on the touchscreen. The short MotionEvent.obtain overloads leave the tool type unknown. */
    static MotionEvent touchEvent(long downTime, long eventTime, int action, float x, float y) {
        MotionEvent.PointerProperties properties = new MotionEvent.PointerProperties();
        properties.id = 0;
        properties.toolType = MotionEvent.TOOL_TYPE_FINGER;
        MotionEvent.PointerCoords coordinates = new MotionEvent.PointerCoords();
        coordinates.x = x;
        coordinates.y = y;
        coordinates.pressure = 1;
        coordinates.size = 1;
        return MotionEvent.obtain(downTime, eventTime, action,
            1, new MotionEvent.PointerProperties[] {properties},
            new MotionEvent.PointerCoords[] {coordinates}, 0, 0, 1, 1, 0, 0,
            InputDevice.SOURCE_TOUCHSCREEN, 0);
    }

    /**
     * Sends a touch to the app. On a busy device, its window can show a moment before it takes touches,
     * and Android refuses those that would land behind it, so this repeats the first one of a gesture.
     */
    static void sendTouch(MotionEvent event) {
        long deadline = SystemClock.uptimeMillis() + 5000;
        while (true) {
            try {
                InstrumentationRegistry.getInstrumentation().sendPointerSync(event);
                return;
            } catch (IllegalArgumentException refused) {
                if (event.getActionMasked() != MotionEvent.ACTION_DOWN || SystemClock.uptimeMillis() > deadline) throw refused;
                SystemClock.sleep(50);
            }
        }
    }

    /** Keeps Android 13 and later from covering the app with the permission's dialog. */
    static void grantNotifications() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        instrumentation.getUiAutomation().grantRuntimePermission(
            instrumentation.getTargetContext().getPackageName(), Manifest.permission.POST_NOTIFICATIONS);
    }

    /** This device's address on the local network, where casting finds other devices. */
    static InetAddress wifiAddress() throws Exception {
        ensureEmulatorWifiRoute();
        ConnectivityManager manager = InstrumentationRegistry.getInstrumentation().getTargetContext().getSystemService(ConnectivityManager.class);
        for (Network network : manager.getAllNetworks()) {
            NetworkCapabilities capabilities = manager.getNetworkCapabilities(network);
            if (capabilities == null || !capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) continue;
            for (LinkAddress link : manager.getLinkProperties(network).getLinkAddresses()) {
                if (link.getAddress() instanceof Inet4Address) return link.getAddress();
            }
        }
        throw new AssertionError("Wi-Fi IPv4 address");
    }

    /**
     * A busy emulator can drop virtual Wi-Fi beacons mid-shard and rejoin
     * without wlan0's routing table, which causes bound multicast sends to fail
     * with ENETUNREACH. Reconnect AndroidWifi before starting a DLNA test when
     * wlan0's default route is missing.
     */
    private static void ensureEmulatorWifiRoute() throws Exception {
        java.util.regex.Pattern route = java.util.regex.Pattern.compile("default via .* dev wlan0 table");
        if (route.matcher(FailureDiagnostics.shell("ip -4 route show table all")).find()) return;
        if (!FailureDiagnostics.shell("cmd wifi list-networks").contains("AndroidWifi")) return;
        FailureDiagnostics.shell("cmd wifi set-wifi-enabled disabled");
        long disableDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30);
        while (!FailureDiagnostics.shell("cmd wifi status").contains("Wifi is disabled") && System.nanoTime() < disableDeadline) {
            Thread.sleep(500);
        }
        FailureDiagnostics.shell("cmd wifi set-wifi-enabled enabled");
        long enableDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30);
        while (!FailureDiagnostics.shell("cmd wifi status").contains("Wifi is enabled") && System.nanoTime() < enableDeadline) {
            Thread.sleep(500);
        }
        FailureDiagnostics.shell("cmd wifi connect-network AndroidWifi open");
        long routeDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(60);
        while (!route.matcher(FailureDiagnostics.shell("ip -4 route show table all")).find() && System.nanoTime() < routeDeadline) {
            Thread.sleep(500);
        }
    }
}
