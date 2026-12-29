package org.opentubex.app.watch

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.put
import org.opentubex.app.core.t
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtLoadingMore
import org.opentubex.app.design.Otx
import org.opentubex.app.design.ShimmerHost
import org.opentubex.app.design.SkeletonLine
import org.opentubex.app.design.cardBackground
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.recordsBackdrop
import org.opentubex.app.design.rememberBackdrop
import org.opentubex.app.design.shimmer
import org.opentubex.app.shell.LocalNavigator
import org.opentubex.app.shell.Navigator

/** Wider lists show replies as large as the comments they answer. */
private val NARROW = 520.dp
/** From the edge of a card or sheet to what is in it. */
private val PADDING = 16.dp

/**
 * The comments of a session as a list that scrolls by itself. Pages of posts
 * and media put what the comments are about into [header], so that all of it
 * scrolls as one.
 *
 * @param sessionId of the watch page, or what `comments.open` returned for a post
 * @param onSeek plays the video from a timestamp of a comment. Without it, timestamps are plain text.
 * @param isCard puts them into a card of their own, for pages that are not one card as a whole
 */
@Composable
fun CommentList(
    sessionId: String,
    modifier: Modifier = Modifier,
    navigator: Navigator = LocalNavigator.current,
    scroll: LazyListState = rememberLazyListState(),
    contentPadding: PaddingValues = PaddingValues(),
    onSeek: ((Double) -> Unit)? = null,
    isCard: Boolean = false,
    header: LazyListScope.() -> Unit = {},
) {
    val comments = rememberComments(sessionId)
    val isNarrow = rememberIsNarrow(scroll, PADDING)
    LazyColumn(modifier.fillMaxWidth().ftScrollbar(scroll), scroll, contentPadding) {
        header()
        commentsCard(comments, navigator, onSeek, isNarrow, PADDING) { isFirst, isLast, content -> if (isCard) CardRow(isFirst, isLast, content) else content() }
    }
    ShowHighlighted(comments, scroll, after = 1)
}

/** A row of a card whose rows are entries of a list. */
@Composable
private fun CardRow(isFirst: Boolean, isLast: Boolean, content: @Composable () -> Unit) {
    val radius = 12.dp * Otx.shapes.roundness
    val top = if (isFirst) radius else 0.dp
    val bottom = if (isLast) radius else 0.dp
    val shape = RoundedCornerShape(top, top, bottom, bottom)
    Box(Modifier.fillMaxWidth().clip(shape).cardBackground(shape)) { content() }
}

/** The comments as a card of a page, whose rows are entries of its list. */
fun LazyListScope.commentsCard(
    comments: CommentsUi,
    navigator: Navigator,
    onSeek: ((Double) -> Unit)?,
    isNarrow: Boolean,
    inset: Dp,
    frame: @Composable (isFirst: Boolean, isLast: Boolean, content: @Composable () -> Unit) -> Unit,
) {
    item("comments:header") { frame(true, false) { CommentsCardHeader(comments, isNarrow, Modifier.padding(start = inset, top = PADDING, end = inset)) } }
    comments(comments, navigator, onSeek, isNarrow, inset) { content -> frame(false, false, content) }
    item("comments:end") { frame(false, true) { Spacer(Modifier.height(1.dp)) } }
}

/** Whether the list is too narrow for large replies. @param padding between its edges and what belongs to the comments */
@Composable
internal fun rememberIsNarrow(scroll: LazyListState, padding: Dp): Boolean {
    val density = LocalDensity.current
    val isPhone = Otx.window.isPhone
    val isNarrow by remember(scroll, density, isPhone) {
        derivedStateOf {
            val width = scroll.layoutInfo.viewportSize.width
            if (width == 0) isPhone else with(density) { width.toDp() } - padding * 2 <= NARROW
        }
    }
    return isNarrow
}

/** The comments in a panel of their own, below the player of a phone or beside a video that fills the window. */
@Composable
internal fun CommentsPanel(ui: WatchUi, place: PanelPlace, onClose: () -> Unit, modifier: Modifier = Modifier) {
    val session = ui.sessionId
    Column(modifier) {
        // The section only exists once the video has started.
        val comments = session?.let { rememberComments(it) }
        if (comments?.state == null) {
            PanelHeader(t("Comments.Comments"), "comment", place, onClose)
            return@Column CommentsSkeleton(Modifier.padding(PADDING))
        }
        val backdrop = if (place == PanelPlace.Dock) rememberBackdrop(DOCK_BLUR, Otx.colors.token("fullscreen-dock-bg", Otx.colors.card).copy(alpha = 1f)) else null
        CommentsHeader(comments, place, backdrop, onClose)
        val scroll = rememberLazyListState()
        StayAtTop(comments, scroll)
        val isNarrow = rememberIsNarrow(scroll, 0.dp)
        LazyColumn(Modifier.weight(1f).fillMaxWidth().recordsBackdrop(backdrop).ftScrollbar(scroll), scroll) {
            comments(comments, ui.navigator, ui::seek, isNarrow, inset = if (place == PanelPlace.Dock) 0.dp else PADDING, isPanel = true)
        }
        ShowHighlighted(comments, scroll, isPanel = true)
    }
}

/**
 * The comments as entries of any list, without their header.
 *
 * @param inset from the edges of the list to what is in it. Comments stand a little further in.
 * @param isPanel whether they have a header that does not scroll with them
 */
fun LazyListScope.comments(
    comments: CommentsUi,
    navigator: Navigator,
    onSeek: ((Double) -> Unit)?,
    isNarrow: Boolean,
    inset: Dp,
    isPanel: Boolean = false,
    frame: @Composable (@Composable () -> Unit) -> Unit = { it() },
) {
    val state = comments.state ?: return item("comments:loading") { frame { CommentsSkeleton(Modifier.padding(PADDING)) } }
    val account = state.account
    val padded = Modifier.fillMaxWidth().padding(horizontal = inset)
    if (state.canLoad) item("comments:load") { frame { LoadComments(comments, state, padded) } }
    // A dock has no padding of its own, but its box lines up with the comments.
    if (account != null && state.message == null && !state.canLoad && !state.loading) item("comments:write", "composer") {
        frame { NewComment(comments, account, (if (inset == 0.dp) Modifier.padding(horizontal = PADDING - 1.dp) else padded).padding(top = 16.dp, bottom = 34.dp)) }
    }
    if (state.message != null) item("comments:message") { frame { NoComments(comments, state, state.message, isPanel, isNarrow, Modifier.padding(horizontal = inset)) } }
    if (state.loading) item("comments:loading") { frame { Box(padded.padding(vertical = 100.dp), Alignment.Center) { FtLoader() } } }
    state.timedHint?.let { text -> item("comments:timed") { frame { Text(text, padded.padding(top = 8.dp, bottom = 16.dp), Otx.colors.textSecondary, style = Otx.type.plainSmall.copy(fontSize = 13.sp, lineHeight = 17.sp)) } } }
    if (state.shown) threads(comments, state, navigator, onSeek, ThreadLayout(inset + PADDING - 1.dp, isNarrow), frame)
    state.filters.emptyText?.let { text -> item("comments:empty") { frame { Text(text, padded.padding(vertical = 24.dp), Otx.colors.textSecondary, textAlign = TextAlign.Center, style = Otx.type.plain) } } }
    val more = state.more
    if (more.available || more.loading) item("comments:more") {
        if (more.automatic) LaunchedEffect(state.count, more.loading) { if (!more.loading) comments.run("more") }
        frame {
            if (more.automatic || more.loading) FtLoadingMore()
            else Box(padded.padding(vertical = 8.dp), Alignment.Center) { FtButton(t("Comments.Load More Comments"), { comments.run("more") }, icon = "arrow-down") }
        }
    }
}

private fun LazyListScope.threads(comments: CommentsUi, state: CommentsState, navigator: Navigator, onSeek: ((Double) -> Unit)?, layout: ThreadLayout, frame: @Composable (@Composable () -> Unit) -> Unit) {
    // A pinned comment can come again further down, and keys must not repeat.
    val used = HashSet<String>()
    fun key(id: String) = if (used.add(id)) id else "$id#${used.size}".also(used::add)
    for (index in 0 until state.count) {
        val thread = comments[index]
        if (thread == null) {
            item("comment:$index", "commentSkeleton") {
                SideEffect { comments.shows(index) }
                frame { SkeletonComment(Modifier.padding(horizontal = layout.inset, vertical = 15.dp)) }
            }
            continue
        }
        val rows = thread.replyRows
        item(key(thread.id), "comment") {
            SideEffect { comments.shows(index) }
            frame { CommentRow(comments, thread, navigator, onSeek, layout, endsThread = rows.isEmpty()) }
        }
        rows.forEachIndexed { place, row ->
            val endsThread = place == rows.lastIndex
            if (row.comment != null) item(key(row.id), "reply") { frame { CommentRow(comments, row.comment, navigator, onSeek, layout, row, endsThread) } }
            else if (row.button != null) item(key(row.id), "replyButton") { frame { ReplyButtonRow(comments, layout, row, row.button, endsThread) } }
        }
    }
}

@Composable
private fun LoadComments(comments: CommentsUi, state: CommentsState, modifier: Modifier) = Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
    if (state.refused) Text(t("Comments.YouTube refused comments"), Modifier.padding(top = 8.dp), textAlign = TextAlign.Center, style = Otx.type.plain)
    FtButton(t("Comments.Click to View Comments"), { comments.run("load") }, Modifier.padding(vertical = 8.dp), icon = "comment")
}

/**
 * Scrolls to the comment that a link names, once it is here.
 *
 * @param after how many entries of the list follow the comments
 * @param isPanel puts it at the top, and not in the middle of the page
 */
@Composable
internal fun ShowHighlighted(comments: CommentsUi, scroll: LazyListState, after: Int = 0, isPanel: Boolean = false) {
    ShowFolded(comments, scroll, after)
    val wanted = comments.state?.highlighted ?: return
    var isShown by rememberSaveable(wanted) { mutableStateOf(false) }
    if (isShown) return
    val gap = with(LocalDensity.current) { 8.dp.roundToPx() }
    LaunchedEffect(comments, wanted) {
        // The core loads the replies until it has found the one that is meant.
        snapshotFlow { comments.find(wanted) }.filterNotNull().first()
        val row = comments.placeOf(wanted, scroll, after) ?: return@LaunchedEffect
        if (isPanel) scroll.scrollToItem(row, -gap) else scroll.center(row, animated = true)
        isShown = true
    }
}

/** Replies that were hidden from below them leave the list somewhere else, so this returns to the comment that they belong to. */
@Composable
private fun ShowFolded(comments: CommentsUi, scroll: LazyListState, after: Int) {
    val folded = comments.folded ?: return
    LaunchedEffect(folded) {
        val isHidden = withTimeoutOrNull(2000) { snapshotFlow { comments.find(folded)?.line?.expanded }.first { it == false } } != null
        val place = if (isHidden) comments.placeOf(folded, scroll, after) else null
        if (place != null) {
            val first = scroll.layoutInfo.visibleItemsInfo.firstOrNull()
            if (first == null || place < first.index || place == first.index && first.offset < 0 || scroll.layoutInfo.visibleItemsInfo.none { it.index == place }) scroll.scrollToItem(place)
        }
        comments.folded = null
    }
}

/** Shows a comment that is pinned while the first one is in view. The list would keep that one in place, and hide the new one above it. */
@Composable
private fun StayAtTop(comments: CommentsUi, scroll: LazyListState) {
    val first = comments[0]?.id
    DisposableEffect(first) {
        if (scroll.firstVisibleItemIndex == 0 && scroll.firstVisibleItemScrollOffset == 0) scroll.requestScrollToItem(0)
        onDispose {}
    }
}

/** Where a comment or reply is in the list, or null once it is gone. */
private suspend fun CommentsUi.placeOf(commentId: String, scroll: LazyListState, after: Int): Int? {
    /** The entries that the first threads take in the list. */
    fun entries(threads: Int) = (0 until threads).sumOf { 1 + this[it]?.replyRows.orEmpty().size }
    /** The list only counts replies that came or went once it is laid out again, and until then this is wrong. */
    fun entriesAbove(): Int {
        val more = if (state?.more?.let { it.available || it.loading } == true) 1 else 0
        return scroll.layoutInfo.totalItemsCount - after - more - entries(state?.count ?: 0)
    }
    do {
        val before = snapshotFlow { entriesAbove() }.first { it >= 0 }
        // The second frame begins after the layout of the first.
        repeat(2) { withFrameNanos {} }
    } while (entriesAbove() != before)
    val index = indexOf(commentId.substringBefore('.')) ?: return null
    val thread = this[index] ?: return null
    val row = if (thread.id == commentId) 0 else thread.replyRows.indexOfFirst { it.id == commentId } + 1
    // A reply that is gone has no row, and its thread's is another comment.
    if (row == 0 && thread.id != commentId) return null
    return entriesAbove() + entries(index) + row
}

@Composable
internal fun CommentsSkeleton(modifier: Modifier = Modifier) = ShimmerHost {
    Column(modifier.fillMaxWidth(), Arrangement.spacedBy(24.dp)) { repeat(4) { SkeletonComment() } }
}

@Composable
private fun SkeletonComment(modifier: Modifier = Modifier) = ShimmerHost {
    Row(modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
        Box(Modifier.size(60.dp).shimmer(CircleShape))
        Column(Modifier.weight(1f), Arrangement.spacedBy(8.dp)) {
            SkeletonLine(Modifier.widthIn(max = 160.dp), share = 0.45f)
            SkeletonLine()
            SkeletonLine(share = 0.7f)
        }
    }
}
