package org.opentubex.app.shell.organizer

import androidx.compose.animation.core.Animatable
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Rect
import org.opentubex.app.core.Core
import org.opentubex.app.design.Otx
import org.opentubex.app.shell.NoInput
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.keys.FocusReturn
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.ui.ShellMotion

/** What the organizer lists. */
internal enum class OrganizerView { Open, Devices, History, Closed }

/** The tab organizer of phones. Main thread only. */
internal object Organizer {
    /** From 0, where the page fills the window, to 1, where it has shrunk into its card. */
    val progress = Animatable(0f)
    private var opener: FocusReturn? = null
    var hasFocus = false
    var isOpen: Boolean by mutableStateOf(false)
        private set
    /** A pull on the header moves it, and its end decides whether it opens. */
    var isPulled: Boolean by mutableStateOf(false)
        private set
    /** Counts the pulls that ended, as one can come and go between two frames. */
    var releases: Int by mutableIntStateOf(0)
        private set
    var view: OrganizerView by mutableStateOf(OrganizerView.Open)
    /** Where the card of the shown tab has its picture, in the window. Null while it is out of view. */
    var cardBounds: Rect? by mutableStateOf(null)

    var query: String by mutableStateOf("")
    val isSearching: Boolean get() = view == OrganizerView.Open && query.isNotEmpty()
    var isSelecting: Boolean by mutableStateOf(false)
        private set
    val selection = mutableStateListOf<String>()

    /** On screen, or on its way there or back. */
    val isShown: Boolean by derivedStateOf { isOpen || isPulled || progress.value > 0f }
    /** The page is between its place and its card. */
    val isMorphing: Boolean by derivedStateOf { progress.value > 0f && progress.value < 1f }

    fun open(view: OrganizerView = OrganizerView.Open) {
        if (!TabStore.tabsEnabled) return
        PlayerSlot.exitFullscreen()
        if (!isOpen) opener = FocusReturn.now()
        prepare()
        this.view = view
        isOpen = true
        isPulled = false
        Core.launch("shell.refreshDevices", NoInput())
    }

    /** What gets the focus back when the organizer has gone. */
    fun takeOpener(): FocusReturn? = opener.also { opener = null }

    private fun prepare() {
        if (isShown) return
        view = OrganizerView.Open
        query = ""
        endSelection()
        TabPreviews.load(TabStore.session?.tabs.orEmpty())
    }

    fun close() {
        isOpen = false
        endSelection()
    }

    /** Follows a pull on the header, from 0 to 1. */
    suspend fun pull(fraction: Float) {
        if (isOpen) return
        prepare()
        isPulled = true
        progress.snapTo(fraction.coerceIn(0f, 1f))
    }

    fun release(opens: Boolean) {
        releases++
        if (opens) open() else isPulled = false
    }

    fun startSelection() {
        isSelecting = true
    }

    fun select(tabId: String) {
        isSelecting = true
        if (tabId !in selection) selection += tabId
    }

    fun toggle(tabId: String) {
        if (!selection.remove(tabId)) selection += tabId
    }

    fun endSelection() {
        isSelecting = false
        selection.clear()
    }

    /** One step back: out of a nested view, the selection or the search, and then out of the organizer. */
    fun goBack() {
        when {
            view == OrganizerView.History || view == OrganizerView.Closed -> view = OrganizerView.Open
            isSelecting -> endSelection()
            isSearching -> query = ""
            else -> close()
        }
    }
}

/** Moves the page into its card and back. */
@Composable
internal fun OrganizerMotion() {
    val reduced = Otx.reducedMotion
    LaunchedEffect(Organizer.isOpen, Organizer.isPulled, Organizer.releases, reduced) {
        if (Organizer.isPulled) return@LaunchedEffect
        val target = if (Organizer.isOpen) 1f else 0f
        Organizer.progress.animateTo(target, androidx.compose.animation.core.tween(240, easing = ShellMotion.organizerEasing))
        if (target != 0f) return@LaunchedEffect
        Organizer.cardBounds = null
        val opener = Organizer.takeOpener()
        if (Organizer.hasFocus) opener?.giveBack()
    }
}
