package org.opentubex.app.watch

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import org.opentubex.app.core.t
import org.opentubex.app.design.FtCard
import org.opentubex.app.design.Otx
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.ownCardGlow

/** How the cards of the page look. */
internal enum class PageCards {
    /** The glow of the window shows through them. */
    OnPage,
    /** Each has a glow of its own. */
    InSheet,
    /** They are parts of a panel, which has the frame for all of them. */
    Flat,
}

internal val LocalPageCards = staticCompositionLocalOf { PageCards.OnPage }

/** A card that shows only a part until it is tapped. The page keeps this, as the card starts anew when it moves to another column. */
internal class FoldedCard(isOpen: Boolean) : ViewModel() {
    var isOpen by mutableStateOf(isOpen)
    /** Its text is longer than what shows while it is folded. */
    var isCut by mutableStateOf(false)
}

/** A card of the wide page, or a part of a panel. */
@Composable
internal fun PageCard(modifier: Modifier = Modifier, onClick: (() -> Unit)? = null, padding: Dp = 16.dp, content: @Composable ColumnScope.() -> Unit) =
    if (LocalPageCards.current != PageCards.OnPage) Column(
        modifier
            .fillMaxWidth()
            .then(if (LocalPageCards.current == PageCards.InSheet) Modifier.clip(Otx.shapes.medium).ownCardGlow(Otx.shapes.medium) else Modifier)
            .then(if (onClick == null) Modifier else Modifier.clickable(onClick = onClick))
            .padding(16.dp)
            .padding(horizontal = cardMargin()),
        content = content,
    )
    else FtCard(modifier.fillMaxWidth(), padding = PaddingValues(padding), onClick = onClick, content = content)

/** Wide windows leave room around each card of the page, also of one that lies flat in a panel. */
@Composable
internal fun cardMargin() = if (fittingColumns(Otx.window.width) > 0) 8.dp else 0.dp

/** Everything about the video in one panel, for Shorts and videos that fill the window. */
@Composable
internal fun MetadataPanel(ui: WatchUi, place: PanelPlace, onClose: () -> Unit, modifier: Modifier = Modifier) = Column(modifier) {
    PanelHeader(t("Video.Metadata"), "circle-info", place, onClose, closeLabel = t("Video.Close Metadata"))
    val video = ui.video
    val scroll = rememberScrollState()
    val isSheet = place == PanelPlace.Sheet
    Column(Modifier.weight(1f).fillMaxWidth().ftScrollbar(scroll).verticalScroll(scroll).padding(if (isSheet) 8.dp else 0.dp), Arrangement.spacedBy(if (isSheet) 8.dp else 0.dp)) {
        CompositionLocalProvider(LocalPageCards provides if (isSheet) PageCards.InSheet else PageCards.Flat) {
            if (video == null || video.loading) {
                InfoSkeleton(video?.title)
                return@CompositionLocalProvider
            }
            InfoCard(ui, video, ui.state, isPhone = false, hidesStats = false, Modifier.padding(bottom = if (isSheet) 0.dp else 4.dp), hidesPanels = true)
            if (video.infoPanels.isNotEmpty()) InfoPanelsCard(video.infoPanels, ui.navigator::openLink)
            if (video.hasDescription) DescriptionCard(ui, video)
            video.summary?.let { SummaryCard(video.videoId, it) }
        }
    }
}
