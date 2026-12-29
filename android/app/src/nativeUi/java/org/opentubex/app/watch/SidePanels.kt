package org.opentubex.app.watch

import android.util.Log
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.FtCard
import org.opentubex.app.design.Otx
import org.opentubex.app.items.sheets.SavePlaylists

private const val MAX_HEIGHT = 1600f

/** How high a panel is until the user changes that, and the least it can be. */
private class PanelSize(val least: Dp, val initial: (window: Dp) -> Dp) {
    constructor(initial: Dp, least: Dp) : this(least, { initial })
}

/** The others keep their height, as what is in them comes and goes. */
private val FITS_CONTENT = setOf(WatchPanel.Chapters, WatchPanel.SponsorBlock, WatchPanel.Transcript, WatchPanel.Queue, WatchPanel.Comments)

private val SIZES = mapOf(
    WatchPanel.Chapters to PanelSize(480.dp, 150.dp),
    WatchPanel.SponsorBlock to PanelSize(460.dp, 180.dp),
    WatchPanel.Transcript to PanelSize(460.dp, 180.dp),
    WatchPanel.Chat to PanelSize(500.dp, 240.dp),
    WatchPanel.Queue to PanelSize(420.dp, 180.dp),
    WatchPanel.Playlist to PanelSize(540.dp, 240.dp),
    WatchPanel.Comments to PanelSize(240.dp) { window -> (window * 0.75f).coerceIn(360.dp, 900.dp) },
)

/** The heights that the user changed, by the IDs of the panels. */
private object PanelHeights {
    private val changed = mutableStateMapOf<String, Float>()
    private var isLoaded = false

    suspend fun load() {
        if (isLoaded) return
        try {
            changed.putAll(Core.call<Map<String, Float>>("watch.panelHeights"))
            isLoaded = true
        } catch (error: CoreException) {
            // The panels have their usual height until the next page.
            Log.w("SidePanels", "The heights are not available", error)
        }
    }

    fun of(panel: WatchPanel, window: Dp) = changed[panel.id] ?: SIZES.getValue(panel).initial(window).value

    /** While the finger moves. */
    fun resize(panel: WatchPanel, window: Dp, by: Float) {
        changed[panel.id] = (of(panel, window) + by).coerceIn(SIZES.getValue(panel).least.value, MAX_HEIGHT)
    }

    fun reset(panel: WatchPanel) {
        changed -= panel.id
        save(panel)
    }

    fun save(panel: WatchPanel) = Core.launch("watch.setPanelHeight", HeightInput(panel.id, changed[panel.id]))

    @Serializable private class HeightInput(val panel: String, val height: Float?)
}

/** The panels with a height of their own, by the names that layouts have for them. */
internal val SIDE_PANELS = mapOf(
    "chapters" to WatchPanel.Chapters, "sponsorBlock" to WatchPanel.SponsorBlock, "transcript" to WatchPanel.Transcript, "liveChat" to WatchPanel.Chat,
    "queue" to WatchPanel.Queue, "playlist" to WatchPanel.Playlist, "comments" to WatchPanel.Comments,
)

private fun Panels.shows(panel: WatchPanel) = when (panel) {
    WatchPanel.Chapters -> chapters && chaptersOpen
    WatchPanel.SponsorBlock -> sponsorBlock && sponsorBlockOpen
    WatchPanel.Transcript -> transcript && transcriptOpen
    WatchPanel.Chat -> chat && chatOpen
    WatchPanel.Queue -> queue > 0
    WatchPanel.Playlist -> playlist
    WatchPanel.Comments -> comments
    else -> false
}

/** Panels of [ids] that stand beside the video of wide pages, or below its card. Each opens and closes in place. */
@Composable
internal fun SidePanels(ui: WatchUi, ids: List<String>, panels: Panels, modifier: Modifier) = Column {
    // A list keeps its place by its first visible entry, so this one must never be empty.
    Spacer(Modifier.height(1.dp))
    for (id in ids) SIDE_PANELS[id]?.let { panel -> key(id) { SidePanel(ui, panel, panels.shows(panel), modifier) } }
}

@Composable
private fun ColumnScope.SidePanel(ui: WatchUi, panel: WatchPanel, isShown: Boolean, modifier: Modifier) = AnimatedVisibility(
    isShown,
    enter = expandVertically(tween(250)) + fadeIn(tween(250)),
    exit = shrinkVertically(tween(250)) + fadeOut(tween(250)),
) {
    val card = @Composable { ResizableCard(panel, modifier) { shape ->
        // The page always has them, so nothing closes them here.
        if (panel == WatchPanel.Comments) CommentsPanel(ui, PanelPlace.Card, onClose = null, shape) else WatchPanelContent(ui, panel, PanelPlace.Card, { ui.toggle(panel) }, shape)
    } }
    if (panel == WatchPanel.SponsorBlock) card() else GlowingCard(onlyExpanded = panel == WatchPanel.Chat, card)
}

/** A card whose height the user sets with the handle in its corner. A double tap there undoes that. */
@Composable
internal fun ResizableCard(panel: WatchPanel, modifier: Modifier = Modifier, content: @Composable (Modifier) -> Unit) {
    LaunchedEffect(Unit) { PanelHeights.load() }
    val window = Otx.window.height
    val height = PanelHeights.of(panel, window)
    FtCard(modifier.fillMaxWidth(), padding = PaddingValues(0.dp)) {
        Box(Modifier.fillMaxWidth()) {
            content(Modifier.fillMaxWidth().then(if (panel in FITS_CONTENT) Modifier.heightIn(max = height.dp) else Modifier.height(height.dp)))
            ResizeHandle(
                onDrag = { PanelHeights.resize(panel, window, it) },
                onEnd = { PanelHeights.save(panel) },
                onReset = { PanelHeights.reset(panel) },
            )
        }
    }
}

@Composable
private fun BoxScope.ResizeHandle(onDrag: (Float) -> Unit, onEnd: () -> Unit, onReset: () -> Unit) {
    val drag by rememberUpdatedState(onDrag)
    val end by rememberUpdatedState(onEnd)
    val reset by rememberUpdatedState(onReset)
    val color = Otx.colors.textTertiary
    Box(
        Modifier
            .align(Alignment.BottomEnd)
            .size(36.dp)
            .semantics { contentDescription = t("Resize Panel") }
            .pointerInput(Unit) { detectTapGestures(onDoubleTap = { reset() }) }
            .pointerInput(Unit) { detectVerticalDragGestures(onDragEnd = { end() }) { change, amount -> change.consume(); drag(amount / density) } }
            .drawBehind {
                // Two strokes across the corner
                val start = if (layoutDirection == LayoutDirection.Rtl) -1f else 1f
                val center = Offset(this.size.width / 2 + 6.dp.toPx() * start, this.size.height / 2 + 6.dp.toPx())
                for (length in listOf(4.dp, 9.dp)) {
                    val half = length.toPx() / 2
                    val shift = (if (length == 4.dp) 2.dp else (-1).dp).toPx()
                    drawLine(color, center + Offset((-half + shift) * start, half + shift), center + Offset((half + shift) * start, -half + shift), 1.5.dp.toPx())
                }
            },
    )
}

/** Any panel of the page, wherever it shows. */
@Composable
internal fun WatchPanelContent(ui: WatchUi, panel: WatchPanel, place: PanelPlace, onClose: () -> Unit, modifier: Modifier = Modifier.fillMaxSize()) = when (panel) {
    WatchPanel.Description -> DescriptionPanel(ui, place, onClose, modifier)
    WatchPanel.Comments -> CommentsPanel(ui, place, onClose, modifier)
    WatchPanel.Transcript -> TranscriptPanel(ui, place, onClose, modifier)
    WatchPanel.Chat -> ChatPanel(ui, place, onClose, modifier)
    WatchPanel.Chapters -> ChaptersPanel(ui, place, onClose, modifier)
    WatchPanel.Playlist -> PlaylistPanel(ui, place, onClose, modifier)
    WatchPanel.Queue -> QueuePanel(ui, place, if (place == PanelPlace.Card) null else onClose, modifier)
    WatchPanel.SponsorBlock -> SponsorBlockPanel(ui, place, onClose, modifier)
    WatchPanel.Save -> Column(modifier) {
        PanelHeader(panel.title(), null, place, onClose)
        ui.video?.let { video -> key(video.videoId) { video.addToPlaylist?.let { SavePlaylists(it, fills = true, onClose) } } }
    }
    WatchPanel.Metadata -> MetadataPanel(ui, place, onClose, modifier)
    WatchPanel.Recommendations -> RecommendationsPanel(ui, place, onClose, modifier)
}
