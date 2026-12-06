package org.opentubex.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.res.Configuration;
import android.view.InputDevice;
import android.view.KeyEvent;

import org.junit.Test;

public class TelevisionTest {
    @Test
    public void tvBoxesWithoutAndroidTvCountAsTelevisions() {
        assertTrue(Television.isTelevision(Configuration.UI_MODE_TYPE_TELEVISION, false, false, true, false));
        assertTrue(Television.isTelevision(Configuration.UI_MODE_TYPE_NORMAL, true, false, true, false));
        assertTrue(Television.isTelevision(Configuration.UI_MODE_TYPE_NORMAL, false, true, true, false));
        assertTrue(Television.isTelevision(Configuration.UI_MODE_TYPE_NORMAL, false, false, false, false));
        // Phones, tablets and computers without a touchscreen keep their layout.
        assertFalse(Television.isTelevision(Configuration.UI_MODE_TYPE_NORMAL, false, false, true, false));
        assertFalse(Television.isTelevision(Configuration.UI_MODE_TYPE_DESK, false, false, false, true));
    }

    @Test
    public void onlyARemotesDpadCountsAsRemote() {
        int down = KeyEvent.ACTION_DOWN;
        int remote = InputDevice.SOURCE_KEYBOARD | InputDevice.SOURCE_DPAD;
        assertTrue(Television.isRemoteDpadKey(down, KeyEvent.KEYCODE_DPAD_DOWN, remote, InputDevice.KEYBOARD_TYPE_NON_ALPHABETIC, remote));
        assertTrue(Television.isRemoteDpadKey(down, KeyEvent.KEYCODE_DPAD_CENTER, remote, InputDevice.KEYBOARD_TYPE_NON_ALPHABETIC, remote));
        // A press that only a D-pad sends, whatever the device reports.
        assertTrue(Television.isRemoteDpadKey(down, KeyEvent.KEYCODE_DPAD_UP, InputDevice.SOURCE_DPAD, InputDevice.KEYBOARD_TYPE_ALPHABETIC, remote));

        // A keyboard's arrow keys
        assertFalse(Television.isRemoteDpadKey(down, KeyEvent.KEYCODE_DPAD_DOWN, remote, InputDevice.KEYBOARD_TYPE_ALPHABETIC, remote));
        // The D-pad of a gamepad, also one without analog sticks
        int gamepad = InputDevice.SOURCE_GAMEPAD | InputDevice.SOURCE_DPAD | InputDevice.SOURCE_KEYBOARD;
        assertFalse(Television.isRemoteDpadKey(down, KeyEvent.KEYCODE_DPAD_DOWN, InputDevice.SOURCE_DPAD, InputDevice.KEYBOARD_TYPE_NON_ALPHABETIC, gamepad));
        assertFalse(Television.isRemoteDpadKey(down, KeyEvent.KEYCODE_DPAD_DOWN, InputDevice.SOURCE_DPAD, InputDevice.KEYBOARD_TYPE_NON_ALPHABETIC, gamepad | InputDevice.SOURCE_JOYSTICK));
        // Other keys of a remote, and releases
        assertFalse(Television.isRemoteDpadKey(down, KeyEvent.KEYCODE_VOLUME_UP, remote, InputDevice.KEYBOARD_TYPE_NON_ALPHABETIC, remote));
        assertFalse(Television.isRemoteDpadKey(down, KeyEvent.KEYCODE_BACK, remote, InputDevice.KEYBOARD_TYPE_NON_ALPHABETIC, remote));
        assertFalse(Television.isRemoteDpadKey(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DPAD_DOWN, remote, InputDevice.KEYBOARD_TYPE_NON_ALPHABETIC, remote));
    }
}
