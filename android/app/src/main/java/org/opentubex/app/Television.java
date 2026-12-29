package org.opentubex.app;

import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.view.InputDevice;
import android.view.KeyEvent;

/**
 * Whether the app runs on a TV, which a remote's D-pad controls. Besides
 * Android TV and Google TV, this covers TV boxes that run plain Android and
 * report neither, once their remote has been used.
 */
final class Television {
    private static final String PREFERENCES = "television";
    private static final String REMOTE_USED = "remoteUsed";
    // Read once per process, then kept in step with the preference.
    private static Boolean remoteUsed;

    private Television() {}

    static boolean isTelevision(Context context) {
        PackageManager packageManager = context.getPackageManager();
        int uiModeType = context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_TYPE_MASK;
        return isTelevision(
            uiModeType,
            packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK),
            packageManager.hasSystemFeature(PackageManager.FEATURE_TELEVISION),
            packageManager.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN),
            packageManager.hasSystemFeature(PackageManager.FEATURE_PC)
        ) || isRemoteUsed(context);
    }

    static boolean isTelevision(int uiModeType, boolean leanback, boolean television, boolean touchscreen, boolean pc) {
        // A device without a touchscreen that is not a computer is controlled with a remote.
        return uiModeType == Configuration.UI_MODE_TYPE_TELEVISION || leanback || television || (!touchscreen && !pc);
    }

    private static synchronized boolean isRemoteUsed(Context context) {
        if (remoteUsed == null) {
            remoteUsed = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).getBoolean(REMOTE_USED, false);
        }
        return remoteUsed;
    }

    /**
     * Remembers a press of a remote's D-pad, so that later starts use the TV
     * defaults.
     * @return whether this is the first press on this device
     */
    static synchronized boolean recordRemoteKey(Context context, KeyEvent event) {
        if (isRemoteUsed(context)) return false;
        if (!isRemoteDpadKey(event)) return false;
        remoteUsed = true;
        context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).edit().putBoolean(REMOTE_USED, true).apply();
        return true;
    }

    static boolean isRemoteDpadKey(KeyEvent event) {
        InputDevice device = event.getDevice();
        return isRemoteDpadKey(
            event.getAction(),
            event.getKeyCode(),
            event.getSource(),
            device == null ? InputDevice.KEYBOARD_TYPE_NONE : device.getKeyboardType(),
            device == null ? 0 : device.getSources()
        );
    }

    /**
     * Whether a key press comes from the D-pad of a remote. A keyboard's arrow
     * keys send the same key codes, but from a device with letter keys, and a
     * gamepad's D-pad is not a remote, even without analog sticks.
     */
    static boolean isRemoteDpadKey(int action, int keyCode, int source, int keyboardType, int deviceSources) {
        if (action != KeyEvent.ACTION_DOWN ||
            (deviceSources & InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD ||
            (deviceSources & InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK) return false;
        switch (keyCode) {
            case KeyEvent.KEYCODE_DPAD_UP:
            case KeyEvent.KEYCODE_DPAD_DOWN:
            case KeyEvent.KEYCODE_DPAD_LEFT:
            case KeyEvent.KEYCODE_DPAD_RIGHT:
            case KeyEvent.KEYCODE_DPAD_CENTER:
                break;
            default:
                return false;
        }
        return keyboardType == InputDevice.KEYBOARD_TYPE_NON_ALPHABETIC || source == InputDevice.SOURCE_DPAD;
    }
}
