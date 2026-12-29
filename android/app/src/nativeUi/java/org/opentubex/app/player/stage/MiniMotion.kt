package org.opentubex.app.player.stage

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.spring
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.opentubex.app.design.InterfaceMotion
import org.opentubex.app.player.WatchHandle
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.pages.PageAhead
import org.opentubex.app.shell.pages.PageState
import org.opentubex.app.shell.tabs.entryFor

/**
 * The way between the page and the mini player, which a finger can lead. While
 * it [isMoving], the picture is above the pages and changes its place and size
 * with [progress], from 0 on the page to 1 in the bar.
 */
@Stable
class MiniMotion internal constructor(private val scope: CoroutineScope) {
    private val animation = Animatable(0f)
    val progress: Float get() = animation.value
    var isMoving: Boolean by mutableStateOf(false)
        private set
    /** Whether it started on the page, whose content then fades with it. */
    var leavesPage: Boolean by mutableStateOf(false)
        private set
    /** Whether it started in the bar. */
    private var leavesBar: Boolean by mutableStateOf(false)
    /** Only the bar fades in, with the picture in it, as the video has already left the window with its page. */
    var onlyFadesIn: Boolean by mutableStateOf(false)
        private set
    /** The page that shows the one below it meanwhile. */
    private var revealing: PageState? = null

    /** Where the player is on its page, or was when that last showed. */
    internal var pageBounds: Rect by mutableStateOf(Rect.Zero)
    /** A gesture has moved the page away sideways, such as a swipe to another tab. */
    private var isAside = false
    /** The bar, and the picture in it. */
    internal var barBounds: Rect by mutableStateOf(Rect.Zero)
    internal var pictureInBar: Rect by mutableStateOf(Rect.Zero)
    private var settling: Job? = null

    /** How far the finger goes for the whole way. */
    val distance: Float get() = maxOf(1f, kotlin.math.abs(barBounds.top - pageBounds.top))

    fun begin(fromPage: Boolean): Boolean {
        if (isMoving || pageBounds.isEmpty || barBounds.isEmpty) return false
        settling?.cancel()
        leavesPage = fromPage
        leavesBar = !fromPage
        scope.launch { animation.snapTo(if (fromPage) 0f else 1f) }
        isMoving = true
        if (fromPage) PlayerStage.slot?.let {
            it.page.revealsPageBelow = WatchSessions.returnsWhenMinimized(it.handle)
            revealing = it.page
            if (!it.page.revealsPageBelow) PlayerSlot.pageBelow = entryFor(WatchSessions.PAGE_BELOW)
        }
        if (!fromPage) PlayerSlot.pageAhead = WatchSessions.current?.let(WatchSessions::entryToReturnTo)?.let { (tab, entry) -> PageAhead(tab, entry, ::returningOpacity, ::returningContentOpacity) }
        return true
    }

    /** Leads the video from the bar back to its page. */
    fun restore(handle: WatchHandle, onArrived: () -> Unit) {
        if (begin(fromPage = false)) end(commits = true, velocity = 0f, handle, onArrived)
        else if (!isMoving) WatchSessions.returnToPage(handle)
    }

    fun drag(distance: Float) {
        val part = (distance / this.distance).coerceIn(0f, 1f)
        scope.launch { animation.snapTo(if (leavesPage) part else 1 - part) }
    }

    /**
     * @param velocity in pixels per second, along the way
     * @return ends once the picture has its place
     */
    fun end(commits: Boolean, velocity: Float, handle: WatchHandle, onArrived: () -> Unit): Job {
        settling?.cancel()
        return scope.launch(InterfaceMotion) {
            val target = if (leavesPage == commits) 1f else 0f
            settle(target, velocity / distance * if (leavesPage) 1 else -1)
            if (commits) onArrived()
            // The picture stays above the pages until the bar or the page has its place for it.
            if (commits && leavesPage) {
                PlayerStage.isMiniHidden = false
                arrivesAt = PlayerStage.Place.Mini
                WatchSessions.minimize(handle)
                withTimeoutOrNull(PAGE_TIMEOUT_MS) { snapshotFlow { PlayerStage.place }.first { it == PlayerStage.Place.Mini } }
            } else if (commits) {
                arrivesAt = PlayerStage.Place.Inline
                WatchSessions.returnToPage(handle)
                withTimeoutOrNull(PAGE_TIMEOUT_MS) { snapshotFlow { PlayerStage.place == PlayerStage.Place.Inline && PlayerStage.slot?.bounds?.isEmpty == false }.first { it } }
            }
            finish()
        }.also { settling = it }
    }

    /** Docking glides, and coming back is quicker. Neither goes beyond its end, however fast the finger was. */
    private suspend fun settle(target: Float, velocity: Float) {
        val isDocking = target == 1f
        if (isDocking) animation.updateBounds(upperBound = 1f) else animation.updateBounds(lowerBound = 0f)
        animation.animateTo(target, if (isDocking) COLLAPSE else EXPAND, velocity)
        animation.updateBounds(null, null)
    }

    /** Where a finger has led the picture already, so that it does not go there once more. */
    private var arrivesAt: PlayerStage.Place? = null

    /** The video changed its place. Without a finger, such as after Back, the picture finds its way itself. */
    internal fun onPlaceChanged(from: PlayerStage.Place, to: PlayerStage.Place) {
        val hasArrived = arrivesAt == to
        arrivesAt = null
        if (hasArrived) return
        if (from == PlayerStage.Place.Inline && to == PlayerStage.Place.Mini) run(toBar = true)
        else if (from == PlayerStage.Place.Mini && to == PlayerStage.Place.Inline) run(toBar = false)
    }

    private fun run(toBar: Boolean) {
        if (isMoving || pageBounds.isEmpty || barBounds.isEmpty) return
        settling?.cancel()
        leavesPage = false
        leavesBar = !toBar
        onlyFadesIn = toBar && isAside
        isMoving = true
        settling = scope.launch(InterfaceMotion) {
            animation.snapTo(if (toBar) 0f else 1f)
            settle(if (toBar) 1f else 0f, 0f)
            finish()
        }
    }

    private fun finish() {
        isMoving = false
        leavesPage = false
        onlyFadesIn = false
        PlayerSlot.pageAhead = null
        PlayerSlot.pageBelow = null
        revealing?.revealsPageBelow = false
        revealing = null
    }

    internal fun onShown(bounds: Rect, isAtRest: Boolean) {
        isAside = !isAtRest
        if (isAtRest) pageBounds = bounds
    }

    /** Where the picture is on its way. */
    fun currentBounds(): Rect {
        val target = pictureInBar.translate(barBounds.topLeft)
        fun between(from: Float, to: Float) = from + (to - from) * progress
        return Rect(between(pageBounds.left, target.left), between(pageBounds.top, target.top), between(pageBounds.right, target.right), between(pageBounds.bottom, target.bottom))
    }

    /** What is left of the page's content. */
    fun pageOpacity(density: Density): Float = with(density) { if (isMoving && leavesPage) 1f - (progress * distance / FADE_DISTANCE.toPx()).coerceIn(0f, 1f) else 1f }

    /** The bar comes once the picture has left the page, and is gone halfway back. */
    fun barOpacity(): Float = if (!isMoving) 1f else if (leavesBar) (2 * progress - 1f).coerceIn(0f, 1f) else ((progress - 0.2f) / 0.4f).coerceIn(0f, 1f)

    /** The page that fades in covers the one below first, so that the two never show through each other. */
    private fun returningOpacity(): Float = ((1f - progress - 0.08f) / 0.22f).coerceIn(0f, 1f)
    private fun returningContentOpacity(): Float = ((1f - progress - 0.3f) / 0.7f).coerceIn(0f, 1f)

    private companion object {
        // Those of spring.js, which end within two pixels of the way.
        val COLLAPSE: AnimationSpec<Float> = spring(dampingRatio = 1f, stiffness = 130f, visibilityThreshold = 0.003f)
        val EXPAND: AnimationSpec<Float> = spring(dampingRatio = 0.9f, stiffness = 300f, visibilityThreshold = 0.003f)
        const val PAGE_TIMEOUT_MS = 1_000L
        val FADE_DISTANCE = 96.dp
    }
}
