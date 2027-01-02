package org.opentubex.app.settings

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.EnterExitState
import androidx.compose.animation.core.rememberTransition
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.calculateEndPadding
import androidx.compose.foundation.layout.calculateStartPadding
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.max
import androidx.compose.ui.unit.min
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.flow.first
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.Settings
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.design.*
import org.opentubex.app.design.BoxWithConstraints
import org.opentubex.app.shell.LocalOverlays
import org.opentubex.app.shell.Overlays
import org.opentubex.app.shell.ui.rememberBackTransition

/** Narrower windows show either the menu or a page. */
private val TWO_PANE_WIDTH = 760.dp

/** What every part of the settings uses. */
@Immutable
internal class SettingsScope(val place: SettingsPlace, val host: SettingsHost, val overlays: Overlays, val actions: SettingsActions, val files: SettingsFiles)

/** What the system's bars and the display's cutout cover of the window. Only the end of a page leaves room for it, as the window itself keeps clear at its sides. */
internal val LocalPageInsets = staticCompositionLocalOf { PaddingValues() }

internal val LocalSettingsScope = staticCompositionLocalOf<SettingsScope> { error("Outside the settings") }

@Serializable
private class MatchInput(val section: String, val match: JsonElement)

@Serializable
private class SectionInput(val section: String, val subpage: String?)

@Serializable
private class SectionPlace(val category: String, val tab: String? = null)

/** The settings window. It fills its place, and handles Back within its pages. */
@Composable
fun SettingsScreen(request: SettingsRequest, host: SettingsHost, modifier: Modifier = Modifier) {
    val place = SettingsPlace.current
    val overlays = LocalOverlays.current
    val context = LocalContext.current
    val scope = remember(host, overlays) {
        SettingsScope(place, host, overlays, SettingsActions { overlays.toast(it, "circle-exclamation") }, SettingsFiles(context))
    }
    LaunchedEffect(Unit) { SettingsTree.load(context) }
    LaunchedEffect(request) { place.follow(request) }

    val bars = WindowInsets.systemBars.union(WindowInsets.displayCutout)
    Box(modifier.fillMaxSize()) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            // On a tablet the settings are a card, which the system's bars do not reach.
            val fillsWindow = constraints.maxHeight >= LocalWindowInfo.current.containerSize.height
            val insets = if (fillsWindow) bars.asPaddingValues() else PaddingValues()
            val direction = LocalLayoutDirection.current
            CompositionLocalProvider(
                LocalSettingsScope provides scope,
                LocalPageInsets provides insets,
            ) {
                var unlocked by rememberSaveable { mutableStateOf(false) }
                val hasPassword by rememberSetting("settingsPassword", false)
                val isLocked = hasPassword && !unlocked && place.view == SettingsView.Settings
                // The pages below have handlers of their own, which come first.
                BackHandler(enabled = !isLocked && place.canGoBack) { place.back() }
                val width = maxWidth - insets.calculateStartPadding(direction) - insets.calculateEndPadding(direction)
                val isOnePane = width < TWO_PANE_WIDTH
                val tree = SettingsTree.loaded
                val listed = if (tree == null) emptySet() else rememberListedTabs(tree, width, isOnePane)
                SideEffect {
                    place.isOnePane = isOnePane
                    place.listsTabs = listed
                }
                FollowCore()
                val dialog = place.dialog
                if (dialog != null && !isLocked) SettingsDialogs[dialog.id]?.invoke(dialog) { if (place.dialog === dialog) place.dialog = null }
                Column(Modifier.fillMaxSize().then(if (fillsWindow) Modifier else Modifier.consumeWindowInsets(bars))) {
                    SettingsTopBar(isOnePane, width, isLocked)
                    Box(Modifier.weight(1f).fillMaxWidth().then(if (fillsWindow) Modifier.windowInsetsPadding(bars.only(WindowInsetsSides.Horizontal)) else Modifier)) {
                        when (place.view) {
                            SettingsView.Settings -> when {
                                isLocked -> SettingsLock { unlocked = true }
                                tree == null || SettingsPages.states == null -> SettingsLoading()
                                else -> SettingsPanes(tree, isOnePane, width)
                            }
                            SettingsView.Downloads -> host.Downloads()
                            SettingsView.Profiles -> host.Profiles()
                            SettingsView.About -> AboutPage()
                            SettingsView.Shortcuts -> ShortcutsPage()
                        }
                    }
                }
            }
        }
    }
}

/** Takes the window to where a request leads. */
private suspend fun SettingsPlace.follow(request: SettingsRequest) {
    val view = SettingsView.entries.find { it.id == request.view } ?: SettingsView.Settings
    openView(view, request.returnsToSettings)
    val section = request.section ?: return
    try {
        val match = request.match?.let { Core.call<MatchInput, SettingMatch?>("settings.placeOf", MatchInput(section, it)) }
        if (match != null) return open(match)
        val found = Core.call<SectionInput, SectionPlace?>("settings.resolveSection", SectionInput(section, request.subpage)) ?: return
        snapshotFlow { SettingsTree.loaded != null && SettingsPages.states != null }.first { it }
        val category = SettingsTree.loaded!!.category(found.category) ?: return
        val subpage = request.subpage?.takeIf { it != found.tab }
        if (found.tab == null) openCategory(category, SettingsPages.states!!.hiddenTabs) else open(found.category, found.tab, listOfNotNull(subpage))
    } catch (error: CoreException) {
        // The window still shows its menu.
    }
}

@Composable
internal fun FollowCore() {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val input = StatesInput(Otx.window.isTablet, SystemMotion.isReduced)
    LaunchedEffect(lifecycle, input) { lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { SettingsPages.follow(input) } }
}

@Composable
private fun SettingsLoading() = Box(Modifier.fillMaxSize(), Alignment.Center) { FtLoader() }

@Composable
private fun SettingsPanes(tree: SettingsTree, isOnePane: Boolean, width: Dp) {
    val place = LocalSettingsScope.current.place
    val hiddenTabs = SettingsPages.states?.hiddenTabs.orEmpty()
    // What the layout or the settings no longer offer gives way to what they do.
    val path = tree.settle(place.path, isOnePane, place.listsTabs, hiddenTabs)
    SideEffect { if (path != place.path) place.go(path) }
    val host = LocalSettingsScope.current.host
    LaunchedEffect(path.category) { host.showsSection(path.category) }

    val menuWidth = min(max(250.dp, 250.dp * LocalDensity.current.fontScale), width * 0.35f)
    // The page keeps its place when a rotation adds the menu, so that its dialogs stay open.
    Row(Modifier.fillMaxSize()) {
        if (!isOnePane) {
            SettingsMenu(tree, active = path.category, Modifier.width(menuWidth).fillMaxHeight())
            VerticalDivider(thickness = lineWidth(), color = Otx.colors.divider)
        }
        Box(Modifier.weight(1f).fillMaxHeight()) {
            if (place.query.isNotBlank()) SearchResults(Modifier.fillMaxSize())
            else PathContent(path, vertical = !isOnePane, Modifier.fillMaxSize()) {
                if (it.category == null) SettingsMenu(tree, active = null, Modifier.fillMaxSize()) else SettingsPageContent(tree, it)
            }
        }
    }
}

internal fun SettingsTree.settle(path: SettingsPath, isOnePane: Boolean, listsTabs: Set<String>, hiddenTabs: Set<String>): SettingsPath {
    val category = category(path.category) ?: if (isOnePane) return SettingsPath() else categories.first()
    val tabs = category.visibleTabs(hiddenTabs)
    val tab = tabs.find { it.id == path.tab }
    return when {
        tab != null -> path
        category.id in listsTabs -> SettingsPath(category.id)
        else -> SettingsPath(category.id, tabs.first().id)
    }
}

/** The page of a path. Pages slide in from where they were opened, and Back can drag them away again. */
@Composable
private fun PathContent(path: SettingsPath, vertical: Boolean, modifier: Modifier, content: @Composable (SettingsPath) -> Unit) {
    val place = LocalSettingsScope.current.place
    val shown = rememberBackTransition(path, place.parent(), { place.back() })
    val direction = if (LocalLayoutDirection.current == LayoutDirection.Rtl) -1 else 1
    val shift = with(LocalDensity.current) { 28.dp.roundToPx() }
    rememberTransition(shown).AnimatedContent(modifier, transitionSpec = { pathMotion(vertical, shift, direction) }, contentKey = { it }) {
        val isLeaving = transition.targetState == EnterExitState.PostExit
        // What starts to use keys would otherwise lose its focus to the page that is still on its way out.
        Box(Modifier.fillMaxSize().focusProperties { onEnter = { if (isLeaving) cancelFocusChange() } }.keyFocusArea(it)) { content(it) }
    }
}

private fun androidx.compose.animation.AnimatedContentTransitionScope<SettingsPath>.pathMotion(vertical: Boolean, shift: Int, direction: Int): ContentTransform {
    val forward = targetState.depth >= initialState.depth
    val opensPage = targetState.depth != initialState.depth
    val fade = fadeIn(OtxMotion.slowEffects())
    if (vertical && !opensPage) return (fade + slideInVertically(OtxMotion.defaultSpatial()) { shift * 2 / 3 }) togetherWith fadeOut(OtxMotion.fastEffects())
    return if (forward) (fade + slideInHorizontally(OtxMotion.defaultSpatial()) { shift * direction }) togetherWith fadeOut(OtxMotion.fastEffects())
    else fade togetherWith (fadeOut(OtxMotion.slowEffects()) + slideOutHorizontally(OtxMotion.defaultSpatial()) { it / 3 * direction })
}
