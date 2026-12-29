package org.opentubex.app.items

import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.clickable
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.LoaderSize
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.Tone
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.pressSurface
import org.opentubex.app.model.EmptyState
import org.opentubex.app.model.PlatformError

/** Why something could not load, with a button that tries again. */
@Composable
fun ErrorMessage(message: String, onRetry: (() -> Unit)?, modifier: Modifier = Modifier, icon: String = "circle-exclamation", compact: Boolean = false) =
    FtStatusMessage(message, modifier, icon, isError = true, compact = compact, actions = onRetry?.let { retry ->
        { RetryButton(retry) }
    })

@Composable
fun RetryButton(onClick: () -> Unit) =
    FtButton(t("User Playlists.SinglePlaylistView.Retry"), onClick, icon = "arrows-rotate", variant = ButtonVariant.Filled, tone = Tone.Primary)

/** The failure of a request to another site. */
@Composable
fun ErrorMessage(error: PlatformError, onRetry: () -> Unit, modifier: Modifier = Modifier, compact: Boolean = false) {
    val action = error.action
    FtStatusMessage(error.message, modifier, error.icon ?: "circle-exclamation", isError = !error.neutral, compact = compact, actions = action?.let { label ->
        { FtButton(label, onRetry, icon = if (error.canVerify) "shield-halved" else "arrows-rotate", variant = if (compact) ButtonVariant.Tonal else ButtonVariant.Filled, tone = if (compact) Tone.Accent else Tone.Primary) }
    })
}

/** An empty list. [actions] are the buttons for what [EmptyState.action] names. */
@Composable
fun EmptyMessage(state: EmptyState, modifier: Modifier = Modifier, actions: (@Composable (action: String) -> Unit)? = null) =
    FtStatusMessage(state.text, modifier, state.icon, state.description, actions = state.action?.takeIf { actions != null }?.let { action -> { actions?.invoke(action) } })

@Composable
internal fun LoadingList() = Box(Modifier.fillMaxWidth().padding(vertical = 40.dp), Alignment.Center) { FtLoader(label = t("Search Filters.Fetching results. Please wait")) }

/** The end of a list that has more. */
@Composable
internal fun LoadMore(list: ItemList, label: String?) {
    // Where the settings hide every entry, only this shows, and asks for the next page.
    DisposableEffect(list) {
        list.endIsNear = true
        onDispose { list.endIsNear = false }
    }
    val scope = rememberCoroutineScope()
    val load: () -> Unit = { scope.launch { list.loadNext() } }
    val info = list.info
    val error = info.error
    Column(Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
        if (error != null && !info.loadingMore) FtStatusMessage(error, isError = true, compact = true)
        when {
            info.loadingMore || (info.hasMore && list.loadsMoreItself) -> LoadingMore()
            !info.hasMore && error == null -> {}
            label != null -> FtButton(label, load, icon = "arrow-down", tone = Tone.Primary)
            else -> MoreResults(load)
        }
    }
}

@Composable
private fun LoadingMore() = Row(Modifier.padding(vertical = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
    FtLoader(LoaderSize.Compact)
    Text(t("Global.Loading More"), color = Otx.colors.textSecondary, style = Otx.type.supporting)
}

/** The wide bar below results that asks for the next ones. */
@Composable
private fun MoreResults(onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val style = PressStyle(
        colors.searchBar, PressStyle.stateLayer(colors.searchBar, colors.text, 0.08f), PressStyle.stateLayer(colors.searchBar, colors.text, 0.12f),
        radius = 22.5.dp * roundness, pressedRadius = 12.dp * roundness, focus = colors.primary, focusContrast = colors.focusContrast,
    )
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .pressSurface(interactions, style)
            .clickable(interactions, indication = null, role = Role.Button, onClick = onClick)
            .padding(12.dp),
        Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
        Alignment.CenterVertically,
    ) {
        val text = Otx.type.body
        FtIcon("magnifying-glass", null, Modifier.size(iconSizeFor(text.fontSize)))
        Text(t("Search Filters.Fetch more results"), style = text.copy(fontWeight = FontWeight.Medium))
    }
}
