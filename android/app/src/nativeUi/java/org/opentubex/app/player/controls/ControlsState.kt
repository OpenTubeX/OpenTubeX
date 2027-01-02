package org.opentubex.app.player.controls

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.delay

/**
 * Waits until [state] has stayed the same for [timeMs]. An effect with it as a key only starts anew with the next frame,
 * and on a busy device that can come after the end of a mere delay, which then hides what somebody has just used.
 */
internal suspend fun awaitUnchanged(timeMs: Long, state: () -> Any?) {
    do {
        val last = state()
        delay(timeMs)
    } while (state() != last)
}

/** Which of the player's controls show. */
@Stable
class ControlsState {
    var isShown: Boolean by mutableStateOf(true)
        private set
    /** Only the seek bar shows, after a double tap. */
    var showsOnlySeekBar: Boolean by mutableStateOf(false)
        private set
    /** The setting hides some parts of a paused player after a while. */
    var isIdle: Boolean by mutableStateOf(false)
    /** Counts what the viewer does, each of which starts the time until the controls hide again. */
    var activity: Int by mutableIntStateOf(0)
        private set
    /** The open entries of the menu, from `menu` to its submenus. Empty while it is closed. */
    var menu: List<String> by mutableStateOf(emptyList())
        private set
    /** Touches do nothing until the viewer holds the unlock button. */
    var isLocked: Boolean by mutableStateOf(false)
    /** A finger is on the seek bar, or a control has the focus of a remote. */
    var isHeld: Boolean by mutableStateOf(false)
    /** A finger is anywhere on the player. */
    internal var isTouched: Boolean by mutableStateOf(false)

    /** The time display counts down, after a tap on it. */
    var showsRemainingTime: Boolean by mutableStateOf(false)

    /** The offer of a next video that the viewer closed. */
    var dismissedNext: String? by mutableStateOf(null)

    /** The submenu that led back to the open page, which gives the focus of keys back to its entry. */
    internal var leftSubmenu: String? = null
        private set

    val isMenuOpen get() = menu.isNotEmpty()

    /** The end of the button that opens the menu, in the window, which lines up with it on tablets. */
    internal var menuEnd: Float by mutableFloatStateOf(0f)

    /** Where keys are, such as those of a remote. */
    internal val tv = TvFocus()

    /** The codec that the viewer picked in the menu, which lists the one that plays without it. */
    internal var listedCodec: String? by mutableStateOf(null)

    fun show() {
        isShown = true
        showsOnlySeekBar = false
        touch()
    }

    /** @param alone hides the other controls, for a seek of a finger on the video */
    fun showSeekBar(alone: Boolean = false) {
        if (alone) isShown = false
        if (!isShown) showsOnlySeekBar = true
        touch()
    }

    fun hide() {
        isShown = false
        showsOnlySeekBar = false
    }

    fun toggle() = if (isShown) hide() else show()

    fun touch() {
        isIdle = false
        activity++
    }

    fun openMenu(vararg path: String) {
        leftSubmenu = null
        menu = if (path.isEmpty()) listOf(ROOT) else path.toList()
        listedCodec = null
        touch()
    }

    fun openSubmenu(id: String) {
        leftSubmenu = null
        menu = menu + id
        listedCodec = null
        touch()
    }

    /** One level up. */
    fun closeSubmenu() {
        leftSubmenu = menu.lastOrNull()
        menu = menu.dropLast(1)
        touch()
    }

    /** Leads back from the page [id], once what was picked there has loaded, unless the viewer has left it meanwhile. */
    fun closeSubmenu(id: String) {
        if (menu.lastOrNull() == id) closeSubmenu()
    }

    fun closeMenu() {
        menu = emptyList()
        touch()
    }

    internal fun onVideoChanged() {
        isLocked = false
        showsOnlySeekBar = false
        menu = emptyList()
        touch()
    }

    companion object {
        const val ROOT = "menu"
    }
}
