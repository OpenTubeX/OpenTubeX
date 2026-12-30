package org.opentubex.app.watch

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.FtTextField
import org.opentubex.app.design.Otx
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.tabular
import org.opentubex.app.design.userText
import org.opentubex.app.shell.MenuEntry
import org.opentubex.app.shell.overlays.ShellOverlays

private const val PAGE = 100

@Serializable
private data class TranscriptState(
    val loading: Boolean = true,
    val message: TranscriptMessage? = null,
    val languages: List<String> = emptyList(),
    val language: Int = 0,
    val segmentCount: Int = 0,
    val activeIndex: Int = -1,
)

@Serializable
private data class TranscriptMessage(val text: String, val icon: String? = null, val action: String? = null)

@Serializable
private data class TranscriptLine(val index: Int, val start: Double, val text: String = "", val timestamp: String = "")

@Serializable
private data class TranscriptPart(val offset: Int = 0, val count: Int = 0, val items: List<TranscriptLine> = emptyList())

/** The lines around those on screen. The rest of a long transcript stays in the core. */
@Stable
private class TranscriptLines(private val sessionId: String, val query: String) {
    var count by mutableIntStateOf(-1)
    /** A line of the part that could not be read. */
    var failedAt by mutableStateOf<Int?>(null)
        private set
    private val parts = mutableStateMapOf<Int, List<TranscriptLine>>()

    operator fun get(index: Int): TranscriptLine? = parts[index / PAGE]?.getOrNull(index % PAGE)

    fun has(index: Int) = index / PAGE in parts

    suspend fun load(index: Int) {
        val page = index / PAGE
        if (page in parts) return
        failedAt = null
        val part = try {
            Core.call<JsonObject, TranscriptPart>("transcript.segments", buildJsonObject {
                put("sessionId", sessionId)
                put("offset", page * PAGE)
                put("limit", PAGE)
                put("query", query)
            })
        } catch (error: CoreException) {
            // A page that closed or opens again with the core has other lines.
            if (!error.isRestart && !error.isPageClosed) failedAt = index
            return
        }
        parts[page] = part.items
        count = part.count
    }
}

/** What is said in the video, line by line. A tap plays from there. */
@Composable
internal fun TranscriptPanel(ui: WatchUi, place: PanelPlace, onClose: () -> Unit, modifier: Modifier = Modifier) {
    val state = rememberWatchSlice<TranscriptState>(ui, "transcript.state")
    var isSearching by rememberSaveable { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    val hasLines = state != null && !state.loading && state.message == null && state.segmentCount > 0
    Column(modifier) {
        PanelHeader(
            t("Video.Transcript.Title"), "file-lines", place, onClose, closeLabel = t("Video.Transcript.Close"),
            actions = buildList {
                if (hasLines) add(PanelAction("magnifying-glass", t("Video.Transcript.Search"), isActive = isSearching, activeLook = if (place == PanelPlace.Sheet) ActiveLook.None else ActiveLook.Fill) { isSearching = !isSearching; query = "" })
                if (state != null && state.languages.size > 1) {
                    add(PanelAction("language", t("Video.Transcript.Language")) {
                        ShellOverlays.menu(t("Video.Transcript.Language"), state.languages.mapIndexed { index, name ->
                            MenuEntry(name, checked = index == state.language) { ui.run("transcript.language") { put("index", index) } }
                        })
                    })
                }
                if (hasLines) {
                    add(PanelAction("copy", t("Copy")) { ui.run("transcript.copy") })
                    add(PanelAction("download", t("Video.Transcript.Save")) { ui.run("transcript.save") })
                }
            },
        )
        val focus = remember { FocusRequester() }
        AnimatedVisibility(isSearching) {
            LaunchedEffect(Unit) { focus.requestFocus() }
            FtTextField(
                query, { query = it }, t("Video.Transcript.Search"), Modifier.fillMaxWidth().padding(start = 16.dp, top = 16.dp, end = 16.dp).withLabelAbove(),
                placeholder = t("Form Inputs.Search Text Hint"), icon = "magnifying-glass", clearable = true, focusRequester = focus,
            )
        }
        Box(panelBody(place), Alignment.Center) {
            val message = state?.message
            when {
                state == null || state.loading -> FtLoader()
                message != null -> FtStatusMessage(message.text, Modifier.padding(16.dp), icon = message.icon ?: "file-lines", compact = true, actions = message.action?.let { { FtButton(it, { ui.run("transcript.retry") }, icon = "arrows-rotate") } })
                state.segmentCount == 0 -> FtStatusMessage(t("Video.Transcript.Empty"), Modifier.padding(16.dp), icon = "file-lines", compact = true)
                else -> Lines(ui, state, query.trim(), place)
            }
        }
    }
}

@Composable
private fun BoxScope.Lines(ui: WatchUi, state: TranscriptState, query: String, place: PanelPlace) {
    val session = ui.sessionId ?: return
    var searched by remember { mutableStateOf(query) }
    LaunchedEffect(query) {
        if (query.isNotEmpty()) delay(150)
        searched = query
    }
    // Another language or video has other lines.
    val lines = remember(session, searched, state.language, state.segmentCount, ui.video?.videoId) { TranscriptLines(session, searched) }
    LaunchedEffect(lines) { lines.load(maxOf(0, if (searched.isEmpty()) state.activeIndex else 0)) }
    val scope = rememberCoroutineScope()
    val failedAt = lines.failedAt
    val retry = @Composable { FtButton(t("User Playlists.SinglePlaylistView.Retry"), { if (failedAt != null) scope.launch { lines.load(failedAt) } }, icon = "arrows-rotate") }
    if (failedAt != null && lines.count < 0) return FtStatusMessage(t("Video.Transcript.Load Error"), Modifier.padding(16.dp), icon = "file-lines", compact = true, actions = retry)
    if (lines.count == 0) return FtStatusMessage(t("Video.Transcript.No Results"), Modifier.padding(16.dp), icon = "magnifying-glass", compact = true)
    if (lines.count < 0) return FtLoader()
    val list = rememberLazyListState()
    // Not from the lines themselves, as each one on screen would load the part that they share.
    LaunchedEffect(lines, list) { snapshotFlow { list.layoutInfo.visibleItemsInfo.find { !lines.has(it.index) }?.index }.filterNotNull().collect { lines.load(it) } }
    val follow = rememberPlaybackFollow(list, state.activeIndex, isEnabled = searched.isEmpty())
    val isNarrow = Otx.window.width <= 600.dp
    val fill = if (place == PanelPlace.Card) Modifier.fillMaxWidth() else Modifier.fillMaxSize()
    val isDock = place == PanelPlace.Dock
    LazyColumn((if (isDock) fill else fill.padding(top = 16.dp)).ftScrollbar(list) { if (it) follow.leave() }, list, contentPadding = (if (isDock) 8.dp else 16.dp).let { PaddingValues(it, if (isDock) it else 0.dp, it, maxOf(it, follow.syncSpace)) }, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        items(lines.count, key = { it }) { index ->
            // The lines that are here stay, and the list keeps its place.
            if (index == failedAt) return@items Box(Modifier.segment(index == 0, index == lines.count - 1), Alignment.Center) { retry() }
            val line = lines[index]
            val isCurrent = line != null && line.index == state.activeIndex
            Row(
                Modifier
                    .segment(index == 0, index == lines.count - 1, isCurrent)
                    .then(if (line == null) Modifier else Modifier.rowButton({ follow.isFollowing = true; ui.run("transcript.play") { put("start", line.start) } }, shape = segmentShape(index == 0, index == lines.count - 1)))
                    .padding(horizontal = if (isNarrow) 4.dp else 12.dp, vertical = 10.dp),
                Arrangement.spacedBy(12.dp),
            ) {
                val style = Otx.type.body.copy(fontSize = 16.sp, lineHeight = 22.4.sp)
                Text(line?.timestamp.orEmpty(), Modifier.widthIn(min = if (isNarrow) 72.dp else 80.dp), style = style.copy(fontWeight = FontWeight.Bold).tabular())
                Text(line?.text.orEmpty(), Modifier.weight(1f), style = style.userText())
            }
        }
    }
    Box(Modifier.matchParentSize()) { SyncButton(follow, isShown = !follow.isFollowing && searched.isEmpty()) }
}
