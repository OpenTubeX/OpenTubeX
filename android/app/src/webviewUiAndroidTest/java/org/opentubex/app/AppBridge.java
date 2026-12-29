package org.opentubex.app;

import com.getcapacitor.Bridge;

/** The bridge that loads the plugins of this interface. */
final class AppBridge {
    private AppBridge() {}

    static Bridge of(MainActivity activity) {
        return activity.getBridge();
    }
}
