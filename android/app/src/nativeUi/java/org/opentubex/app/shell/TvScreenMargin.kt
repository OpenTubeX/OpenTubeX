package org.opentubex.app.shell

import android.view.View
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsCompat.Type
import org.opentubex.app.core.rememberSetting

/**
 * Keeps the usual layout clear of the edges that TVs may cut off, by making the system's insets larger, which TVs do not
 * have. The TV layout leaves its own margin, see [ShellLayout.tvMargin].
 */
@Composable
internal fun TvScreenMargin(isTelevision: Boolean) {
    val tvLayout by rememberSetting("tvLayout", false)
    val isOn by rememberSetting("tvScreenMargin", true)
    if (!isTelevision || tvLayout || !isOn) return
    val size = LocalWindowInfo.current.containerSize
    // Insets reach the interface through the view that holds it.
    val parent = LocalView.current.parent as? View ?: return
    DisposableEffect(parent, size) {
        val x = size.width / 20
        val y = size.height / 20
        ViewCompat.setOnApplyWindowInsetsListener(parent) { _, insets ->
            WindowInsetsCompat.Builder(insets)
                .setInsets(Type.statusBars(), Insets.add(insets.getInsets(Type.statusBars()), Insets.of(x, y, x, 0)))
                .setInsets(Type.navigationBars(), Insets.add(insets.getInsets(Type.navigationBars()), Insets.of(x, 0, x, y)))
                .build()
        }
        ViewCompat.requestApplyInsets(parent)
        onDispose {
            ViewCompat.setOnApplyWindowInsetsListener(parent, null)
            ViewCompat.requestApplyInsets(parent)
        }
    }
}
