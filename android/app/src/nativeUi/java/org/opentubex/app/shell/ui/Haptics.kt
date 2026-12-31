package org.opentubex.app.shell.ui

import android.view.View
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalView
import org.opentubex.app.design.Haptics

/** The one light tap of the app, for holds and drags, when the haptic feedback setting is on. */
fun View.lightHaptic() = Haptics(this).tap()

@Composable
fun rememberShellHaptics(): () -> Unit {
    val view = LocalView.current
    return remember(view) { { view.lightHaptic() } }
}
