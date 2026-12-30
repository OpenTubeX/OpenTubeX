package org.opentubex.app

import android.app.Dialog
import android.view.KeyEvent
import android.view.View
import androidx.appcompat.app.AppCompatActivity
import androidx.compose.ui.graphics.Color
import org.opentubex.app.design.coverScreen
import org.opentubex.app.design.isBright
import org.opentubex.app.design.setBarIcons
import org.opentubex.app.shell.PlayerSlot

/**
 * Shows the lock screen in a window of its own. Dialogs and menus of the
 * interface are windows too, which a view inside the activity would not cover.
 */
internal fun createAppLock(activity: AppCompatActivity, page: () -> View?): AppLock = object : AppLock(activity, page) {
    private var window: Dialog? = null

    override fun attachOverlay(root: View) {
        window = object : Dialog(activity, android.R.style.Theme_Translucent_NoTitleBar) {
            // The lock decides about keys, as in the activity.
            override fun dispatchKeyEvent(event: KeyEvent): Boolean = interceptKeyEvent(event) || super.dispatchKeyEvent(event)

            @Deprecated("Deprecated in Java")
            override fun onBackPressed() {
                activity.moveTaskToBack(true)
            }
        }.apply {
            setCanceledOnTouchOutside(false)
            setContentView(root)
            window?.run {
                coverScreen()
                setBarIcons(dark = Color(StartupBackground.getColor(activity)).isBright())
            }
        }
    }

    override fun showOverlay(root: View) {
        root.visibility = View.VISIBLE
        PlayerSlot.isAppLocked = true
        val shown = window ?: return
        // Shown again, the window goes above those that opened since.
        shown.dismiss()
        if (!activity.isFinishing && !activity.isDestroyed) shown.show()
    }

    override fun hideOverlay(root: View) {
        root.visibility = View.GONE
        PlayerSlot.isAppLocked = false
        window?.dismiss()
    }
}
