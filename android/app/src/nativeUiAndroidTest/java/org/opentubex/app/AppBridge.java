package org.opentubex.app;

import com.getcapacitor.Bridge;

import java.lang.reflect.Field;

/** The bridge that loads the plugins of this interface. */
final class AppBridge {
    private AppBridge() {}

    /** Starts the core if the activity has not yet. Call it on the main thread. */
    static Bridge of(MainActivity activity) {
        CoreHost.INSTANCE.start(activity);
        try {
            Field bridge = CoreHost.class.getDeclaredField("bridge");
            bridge.setAccessible(true);
            return (Bridge) bridge.get(null);
        } catch (ReflectiveOperationException error) {
            throw new AssertionError(error);
        }
    }
}
