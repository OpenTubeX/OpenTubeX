package org.opentubex.app;

import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.Display;
import android.view.Window;
import android.view.WindowManager;

/**
 * Runs the display at 60 Hz while the player is open and nobody uses the app.
 * WebView asks for the highest rate whenever anything but the video changes, so
 * the progress bar, ambient mode, or the comment preview kept 120 Hz displays
 * at full speed. The window's preference overrides WebView's request.
 */
final class IdleRefreshRate {
    private static final float IDLE_RATE = 60;
    /**
     * Covers flings, for which Android itself speeds up the display for 3 seconds
     * after a touch, and the fade of the player controls, which ends after about 3.1
     * seconds by default.
     */
    private static final long IDLE_DELAY_MS = 4000;

    private final Window window;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable lower = () -> setPreferredRate(findIdleRate());
    private boolean enabled;

    IdleRefreshRate(Window window) {
        this.window = window;
    }

    void setEnabled(boolean enabled) {
        this.enabled = enabled;
        handler.removeCallbacks(lower);
        if (enabled) handler.postDelayed(lower, IDLE_DELAY_MS);
        else setPreferredRate(0);
    }

    void onInteraction() {
        if (!enabled) return;
        setPreferredRate(0);
        handler.removeCallbacks(lower);
        handler.postDelayed(lower, IDLE_DELAY_MS);
    }

    private void setPreferredRate(float rate) {
        WindowManager.LayoutParams attributes = window.getAttributes();
        if (attributes.preferredRefreshRate == rate) return;
        attributes.preferredRefreshRate = rate;
        window.setAttributes(attributes);
    }

    /** Before Android 14, the preference must be the exact rate of a supported mode. 0 if the display must keep its rate. */
    private float findIdleRate() {
        // Older versions may switch the display visibly. TVs do too, since the
        // HDMI connection changes with it. Some TV boxes are only recognized
        // once their remote is used, so check every time.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || Television.isTelevision(window.getContext())) return 0;
        Display display = window.getDecorView().getDisplay();
        if (display == null) return 0;
        Display.Mode current = display.getMode();
        float idleRate = 0;
        boolean faster = false;
        for (Display.Mode mode : display.getSupportedModes()) {
            if (mode.getPhysicalWidth() != current.getPhysicalWidth() ||
                mode.getPhysicalHeight() != current.getPhysicalHeight()) continue;
            if (Math.abs(mode.getRefreshRate() - IDLE_RATE) < 1) idleRate = mode.getRefreshRate();
            else if (mode.getRefreshRate() > IDLE_RATE) faster = true;
        }
        return faster ? idleRate : 0;
    }
}
