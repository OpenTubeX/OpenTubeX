package org.opentubex.app.design

import android.os.Build
import android.view.View
import android.view.Window
import android.view.WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
import android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING
import android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
import androidx.activity.ComponentDialog
import androidx.activity.addCallback
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionContext
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCompositionContext
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.platform.AbstractComposeView
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.window.DialogWindowProvider
import androidx.lifecycle.findViewTreeLifecycleOwner
import androidx.lifecycle.findViewTreeViewModelStoreOwner
import androidx.lifecycle.setViewTreeLifecycleOwner
import androidx.lifecycle.setViewTreeViewModelStoreOwner
import androidx.savedstate.findViewTreeSavedStateRegistryOwner
import androidx.savedstate.setViewTreeSavedStateRegistryOwner
import kotlin.random.Random

/**
 * Compose's `Dialog`, for content that fills the window. Compose's own takes the focus as
 * soon as it shows, whatever its content sets, which is enough for Android 17 to drop the
 * keyboard of the field behind it for a moment.
 */
@Composable
internal fun FullWindowDialog(onBack: () -> Unit, takesFocus: Boolean, content: @Composable () -> Unit) {
    val owner = LocalView.current
    val composition = rememberCompositionContext()
    val back by rememberUpdatedState(onBack)
    val shown by rememberUpdatedState(content)
    val direction = if (LocalLayoutDirection.current == LayoutDirection.Rtl) View.LAYOUT_DIRECTION_RTL else View.LAYOUT_DIRECTION_LTR
    // What the content saves is kept under it.
    val id = rememberSaveable { Random.nextInt(1, Int.MAX_VALUE) }
    val dialog = remember(owner) { FullWindow(owner, id, composition, { back() }) { shown() } }
    fun update() {
        dialog.setFocusable(takesFocus)
        dialog.view.layoutDirection = direction
    }
    DisposableEffect(dialog) {
        update()
        dialog.show()
        onDispose {
            dialog.dismiss()
            dialog.view.disposeComposition()
        }
    }
    SideEffect(::update)
}

private class FullWindow(owner: View, id: Int, composition: CompositionContext, private val onBack: () -> Unit, content: @Composable () -> Unit) :
    ComponentDialog(owner.context, android.R.style.Theme_Translucent_NoTitleBar) {
    private val shownIn = window!!
    val view = FullWindowView(owner, shownIn, content)

    init {
        view.id = id
        view.setParentCompositionContext(composition)
        setContentView(view)
        view.setViewTreeLifecycleOwner(owner.findViewTreeLifecycleOwner())
        view.setViewTreeViewModelStoreOwner(owner.findViewTreeViewModelStoreOwner())
        view.setViewTreeSavedStateRegistryOwner(owner.findViewTreeSavedStateRegistryOwner())
        shownIn.coverScreen()
        // The content makes room for the keyboard itself, for which older versions only tell its size this way.
        @Suppress("DEPRECATION") shownIn.setSoftInputMode(if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) SOFT_INPUT_ADJUST_NOTHING else SOFT_INPUT_ADJUST_RESIZE)
        onBackPressedDispatcher.addCallback(this) { onBack() }
    }

    fun setFocusable(isFocusable: Boolean) = shownIn.setFlags(if (isFocusable) 0 else FLAG_NOT_FOCUSABLE, FLAG_NOT_FOCUSABLE)

    /** Escape would close it at once otherwise. */
    override fun cancel() = onBack()
}

private class FullWindowView(owner: View, override val window: Window, private val content: @Composable () -> Unit) : AbstractComposeView(owner.context), DialogWindowProvider {
    @Composable
    override fun Content() = content()
}
