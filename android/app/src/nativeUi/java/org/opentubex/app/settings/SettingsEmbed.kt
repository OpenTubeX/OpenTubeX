package org.opentubex.app.settings

import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import org.opentubex.app.design.Otx
import org.opentubex.app.shell.LocalOverlays

/**
 * Parts of the settings outside their window, such as in the card of the
 * tutorial. The pages that they open show where [EmbeddedPage] is.
 */
@Composable
internal fun EmbeddedSettings(place: SettingsPlace, host: SettingsHost, content: @Composable () -> Unit) {
    val overlays = LocalOverlays.current
    val context = LocalContext.current
    val results = LocalActivityResultRegistryOwner.current!!.activityResultRegistry
    val scope = remember(place, host, overlays, results) {
        SettingsScope(place, host, overlays, SettingsActions { overlays.toast(it, "circle-exclamation") }, SettingsFiles(context, results))
    }
    LaunchedEffect(Unit) { SettingsTree.load(context) }
    CompositionLocalProvider(LocalSettingsScope provides scope) {
        FollowCore()
        content()
    }
}

/** The page that shows, or nothing until its content has loaded. */
@Composable
internal fun EmbeddedPage(place: SettingsPlace, modifier: Modifier = Modifier) = Box(modifier.fillMaxSize()) {
    val tree = SettingsTree.loaded
    if (tree != null && SettingsPages.states != null) SettingsPageContent(tree, place.path)
}

/** The title of the page that shows, null for one without a page above it. */
@Composable
internal fun embeddedPageTitle(place: SettingsPlace): String? {
    val path = place.path
    val category = SettingsTree.loaded?.category(path.category) ?: return null
    return if (path.subpages.isEmpty()) null else subpageDefinition(category, path, path.subpages.lastIndex)?.first
}

/** Light, dark or as the system, and the button that leads to all themes. */
@Composable
internal fun ThemePreferences(state: ThemeState?) {
    val row = SettingsTree.loaded?.row("themeAndColors")
    Column(verticalArrangement = Arrangement.spacedBy((-2).dp)) {
        if (state != null) Box(Modifier.padding(start = 2.dp, top = 2.dp, end = 2.dp)) { ModePicker(state, Otx.type.plainSmall) }
        // The marks at its end have as much room at its start. The row keeps more for them than there is here.
        if (row != null) Box(
            Modifier.padding(start = 32.dp).layout { measurable, constraints ->
                val placeable = measurable.measure(Constraints.fixedWidth(constraints.maxWidth + 16.dp.roundToPx()))
                layout(constraints.maxWidth, placeable.height) { placeable.placeRelative(0, 0) }
            },
        ) { ThemeEntryRow(row) }
    }
}
