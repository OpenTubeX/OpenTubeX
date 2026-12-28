package org.opentubex.app.player.overlays

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.calculateEndPadding
import androidx.compose.foundation.layout.calculateStartPadding
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.flow.collectLatest
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.opentubex.app.core.Core
import org.opentubex.app.core.t
import org.opentubex.app.design.Otx
import org.opentubex.app.design.userText
import org.opentubex.app.items.Effects
import org.opentubex.app.items.cards.clickableLink
import org.opentubex.app.items.pageLink
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.player.WatchHandle
import org.opentubex.app.player.controls.OnVideo
import org.opentubex.app.player.model.ListVideo
import org.opentubex.app.shell.PagePreview
import org.opentubex.app.shell.tabs.TabStore

/** How much of the height the row takes, above which the controls stay. */
internal val TV_UP_NEXT_HEIGHT = 192.dp

@Serializable private class UpNextRow(val items: List<ListVideo> = emptyList())

/** The queue, the rest of the playlist and recommendations, which a television shows below the controls. */
@Composable
internal fun rememberTvUpNext(handle: WatchHandle): List<ListVideo> {
    var videos by remember(handle) { mutableStateOf<List<ListVideo>>(emptyList()) }
    LaunchedEffect(handle) {
        handle.sessionId.collectLatest { id ->
            if (id == null) return@collectLatest
            Core.decode<UpNextRow?>(Core.sliceRaw("${handle.area}.tvUpNext", buildJsonObject { put("sessionId", id) })).collect { videos = it?.items.orEmpty() }
        }
    }
    return videos
}

@Composable
internal fun BoxScope.TvUpNext(handle: WatchHandle, videos: List<ListVideo>, isShown: Boolean, insets: PaddingValues) = AnimatedVisibility(
    isShown, Modifier.align(Alignment.BottomCenter), enter = fadeIn(Otx.motion.defaultEffects()), exit = fadeOut(Otx.motion.defaultEffects()),
) {
    val focus = handle.model.controls.tv
    Column(
        Modifier.fillMaxWidth().height(TV_UP_NEXT_HEIGHT + insets.calculateBottomPadding()).background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0.55f), Color.Black.copy(alpha = 0.85f)))).padding(start = insets.calculateStartPadding(LocalLayoutDirection.current), end = insets.calculateEndPadding(LocalLayoutDirection.current), top = 4.dp, bottom = 16.dp + insets.calculateBottomPadding())
            .onFocusChanged { focus.isOnUpNext = it.hasFocus },
        Arrangement.spacedBy(6.dp),
    ) {
        Text(t("Up Next"), Modifier.padding(horizontal = 24.dp).semantics { heading() }, OnVideo, style = Otx.type.rowTitle.copy(fontSize = 17.sp, fontWeight = FontWeight.SemiBold))
        LazyRow(contentPadding = PaddingValues(horizontal = 24.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            items(videos, key = { it.queueItemId ?: it.playlistItemId ?: it.videoId }) { video -> Tile(video) { open(handle, video) } }
        }
    }
}

private fun open(handle: WatchHandle, video: ListVideo) {
    // Playing it takes it off the queue, as anywhere else.
    if (video.queueItemId != null) Core.launch("queue.play", buildJsonObject { put("key", video.queueItemId) }) { Effects.report(it) }
    else TabStore.open(video.route, PagePreview(video.title, video.thumbnail), tabId = handle.tabId)
}

@Composable
private fun Tile(video: ListVideo, onOpen: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val isFocused by interactions.collectIsFocusedAsState()
    val actions = rememberItemActions()
    val scale by animateFloatAsState(if (isFocused) 1.05f else 1f, Otx.motion.fastSpatial(), label = "tile")
    Column(
        Modifier.width(160.dp).graphicsLayer { scaleX = scale; scaleY = scale }.clickableLink(interactions, { actions.openLinkMenu(pageLink(video.route, video.title)) }, onClick = onOpen), Arrangement.spacedBy(6.dp),
    ) {
        Box(if (isFocused) Modifier.border(3.dp, OnVideo, Otx.shapes.corner(12.dp)) else Modifier) { Thumbnail(video, Modifier.fillMaxWidth(), 12, interactions) }
        Text(video.title, color = OnVideo, style = Otx.type.label.copy(fontSize = 15.sp, lineHeight = 18.sp).userText(), maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}
