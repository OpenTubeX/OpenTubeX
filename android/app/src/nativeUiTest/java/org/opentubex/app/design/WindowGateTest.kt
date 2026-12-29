package org.opentubex.app.design

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WindowGateTest {
    /** Such as the question whether to delete the history, which would then cover the lock screen. */
    @Test
    fun aDialogOpensOnlyOnceTheAppIsUnlocked() {
        var isLocked = true
        val gate = WindowGate { isLocked }
        assertFalse(gate.opens())
        isLocked = false
        assertTrue(gate.opens())
        // The lock screen covers one that is open, which keeps what the user typed.
        isLocked = true
        assertTrue(gate.opens())
    }
}
