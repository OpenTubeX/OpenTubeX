package org.opentubex.app.watch

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.items.Effects
import org.opentubex.app.shell.pages.KeepDraft
import org.opentubex.app.shell.pages.LocalPage

/** Threads that cross at once. Each brings its open replies along. */
private const val PAGE = 25

/** The slice `comments.state`, see src/nativeCore/watch/views/comments.js. */
@Immutable
@Serializable
data class CommentsState(
    val title: String = "",
    val countText: String? = null,
    val loading: Boolean = false,
    val shown: Boolean = false,
    /** Waits for the user to ask for them. */
    val canLoad: Boolean = false,
    /** YouTube does not serve them to this address. */
    val refused: Boolean = false,
    val message: String? = null,
    /** The uploader turned them off. */
    val disabled: Boolean = false,
    val more: MoreComments = MoreComments(),
    val sort: CommentSort? = null,
    val timedHint: String? = null,
    val filters: CommentFilters = CommentFilters(),
    /** The signed-in channel, which can write and rate. */
    val account: CommentAccount? = null,
    val count: Int = 0,
    val highlighted: String? = null,
)

@Immutable
@Serializable
data class MoreComments(val available: Boolean = false, val automatic: Boolean = false, val loading: Boolean = false)

@Immutable
@Serializable
data class CommentSort(val selected: String = "top", val options: List<CommentSortOption> = emptyList())

@Immutable
@Serializable
data class CommentSortOption(val id: String, val label: String, val icon: String? = null)

@Immutable
@Serializable
data class CommentFilters(
    val active: Boolean = false,
    val query: String = "",
    /** The search field is open. */
    val searches: Boolean = false,
    val options: List<CommentFilter> = emptyList(),
    val canUse: Boolean = false,
    val resultText: String? = null,
    val emptyText: String? = null,
)

@Immutable
@Serializable
data class CommentFilter(val id: String, val label: String, val icon: String, val thumbnail: String? = null, val active: Boolean = false)

@Immutable
@Serializable
data class CommentAccount(
    val name: String = "",
    val handle: String? = null,
    val thumbnail: String? = null,
    val channels: Int = 0,
    val replyingTo: String? = null,
    val editing: String? = null,
    val posting: Boolean = false,
)

@Immutable
@Serializable
data class Comment(
    val id: String,
    val author: String = "",
    /** The name with what the search found in it, while there is one. */
    val authorSpans: List<Span>? = null,
    val authorId: String = "",
    val authorRoute: String? = null,
    val authorThumb: String? = null,
    val isOwner: Boolean = false,
    val verified: Boolean = false,
    val verifiedArtist: Boolean = false,
    val memberIcon: String? = null,
    val subscribed: Boolean = false,
    val pinnedBy: String? = null,
    /** Pinned by the user. */
    val pinned: Boolean = false,
    val pinLabel: String = "",
    /** Null where comments cannot be watched for replies. */
    val watched: Boolean? = null,
    val highlighted: Boolean = false,
    val text: List<Span> = emptyList(),
    val translation: Translation? = null,
    val image: CommentImage? = null,
    val time: String = "",
    val isEdited: Boolean = false,
    val likes: String? = null,
    val rating: String? = null,
    val canRate: Boolean = false,
    val canEdit: Boolean = false,
    /** The picture of the creator who liked it. */
    val hearted: String? = null,
    val isHearted: Boolean = false,
    val hasPinnedReply: Boolean = false,
    val line: ReplyLine? = null,
    /** What hangs on the line of a thread. */
    val replyRows: List<ReplyRow> = emptyList(),
)

@Immutable
@Serializable
data class CommentImage(val url: String? = null, val width: Int? = null, val height: Int? = null, val label: String = "", val unavailableText: String = "")

/** The line below the picture of a comment with replies, which shows or hides them. */
@Immutable
@Serializable
data class ReplyLine(val label: String = "", val enabled: Boolean = false, val expanded: Boolean = false)

/** A reply, or a button that shows or hides some. */
@Immutable
@Serializable
data class ReplyRow(
    val id: String,
    /** The comment on whose line it hangs. */
    val parentId: String,
    /** 1 for the replies of a thread, and more for replies to those. */
    val depth: Int = 1,
    /** Which of the lines beside it go on below it, one for each level. */
    val lines: List<Boolean> = emptyList(),
    val comment: Comment? = null,
    val button: ReplyButton? = null,
)

@Immutable
@Serializable
data class ReplyButton(
    /** The method that a tap runs on the parent. */
    val action: String,
    val icon: String,
    val label: String,
    val accessibleLabel: String? = null,
    val loading: Boolean = false,
    /** The picture of the creator, who is among those who replied. */
    val avatar: String? = null,
)

@Serializable
private data class CommentThreads(val offset: Int = 0, val count: Int = 0, val items: List<Comment> = emptyList())

/**
 * The comments of one session of the core: of a video, whose watch page has
 * them, or of a post, whose session `comments.open` returned.
 */
@Stable
class CommentsUi(val sessionId: String) : ViewModel() {
    var state: CommentsState? by mutableStateOf(null)
        internal set
    private val pages = mutableStateMapOf<Int, List<Comment>>()
    internal var lastPage by mutableIntStateOf(0)
    /** What the user is writing, which stays while the comments close. */
    internal val drafts = mutableStateMapOf<String, Draft>()
    /** The box for a new comment is open. */
    internal var isWriting by mutableStateOf(false)
    /** The comment whose line a mouse or key is on. Only drawing reads it. */
    internal var activeLine by mutableStateOf<String?>(null)
    /** The comment or reply whose replies the user just hid from below them. */
    internal var folded by mutableStateOf<String?>(null)
    /** The user just opened the search, which only then takes the focus with its keyboard. */
    internal var opensSearch = false

    internal operator fun get(index: Int): Comment? = pages[index / PAGE]?.getOrNull(index % PAGE)

    internal fun indexOf(threadId: String): Int? = (0 until (state?.count ?: 0)).firstOrNull { this[it]?.id == threadId }

    /** A comment or reply that is here. The ID of a reply starts with that of its thread. */
    internal fun find(commentId: String): Comment? {
        val thread = indexOf(commentId.substringBefore('.'))?.let { this[it] }
        return if (thread?.id == commentId) thread else thread?.replyRows?.find { it.id == commentId }?.comment
    }

    internal fun accept(page: Int, items: List<Comment>) {
        // Threads that did not change stay the same objects, so that they need no new composition.
        val known = pages[page].orEmpty().associateBy(Comment::id)
        pages[page] = items.map { item -> known[item.id]?.takeIf { it == item } ?: item }
    }

    /** The pages around what shows stay up to date. */
    internal val wantedPages: IntRange get() = (lastPage - 1).coerceAtLeast(0)..lastPage + if ((state?.count ?: 0) > (lastPage + 1) * PAGE) 1 else 0

    internal fun shows(index: Int) {
        val page = index / PAGE
        if (page != lastPage) lastPage = page
    }

    internal fun run(method: String, commentId: String? = null, input: JsonObjectBuilder.() -> Unit = {}) =
        Core.launch("comments.$method", body(commentId, input)) { Effects.report(it) }

    /** Closes a box to write in. */
    internal fun close(method: String) = run(method) { put("commentId", null as String?) }

    internal suspend inline fun <reified Result> ask(method: String, commentId: String? = null, noinline input: JsonObjectBuilder.() -> Unit = {}): Result? = try {
        Core.call<JsonObject, Result?>("comments.$method", body(commentId, input))
    } catch (error: CoreException) {
        Effects.report(error)
        null
    }

    private fun body(commentId: String?, input: JsonObjectBuilder.() -> Unit) = buildJsonObject {
        put("sessionId", sessionId)
        if (commentId != null) put("commentId", commentId)
        input()
    }

    internal fun pageInput(page: Int) = SessionPart(sessionId, page * PAGE, PAGE)
}

/** The comments of a session, kept up to date while the caller is on screen. */
@Composable
fun rememberComments(sessionId: String): CommentsUi {
    val comments = viewModel(key = "comments:$sessionId") { CommentsUi(sessionId) }
    // A docked panel has drafts of its own.
    KeepDraft(if (LocalPage.current == null) "dockedComments" else "comments") { comments.drafts.values.any { it.text.isNotBlank() } }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(comments, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            Core.slice<SessionInput, CommentsState?>("comments.state", SessionInput(sessionId)).collect { comments.state = it }
        }
    }
    for (page in comments.wantedPages) key(page) {
        LaunchedEffect(comments, page, lifecycle) {
            lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
                Core.slice<SessionPart, CommentThreads?>("comments.items", comments.pageInput(page)).collect { if (it != null) comments.accept(page, it.items) }
            }
        }
    }
    return comments
}

/**
 * The post whose comments a page shows, for `comments.open`.
 *
 * @param commentId shows first and highlighted, as from a link or notification
 */
@Serializable
data class PostCommentsInput(
    val tabId: String,
    val postId: String,
    /** The channel of the post. */
    val authorId: String,
    val channelName: String = "",
    val channelThumbnail: String = "",
    val commentCount: Int? = null,
    val commentId: String? = null,
    val title: String = "",
)

private class PostComments : ViewModel() {
    var sessionId: String? by mutableStateOf(null)
        private set
    private var isCleared = false
    /** The page of the core that knows the session. One that replaced it has forgotten it. */
    private var generation = 0
    val isOpen get() = sessionId != null && generation == Core.generation.value

    /** The core opens the comments also when the viewer leaves the post meanwhile, and then has to close them. */
    suspend fun open(input: PostCommentsInput) = withContext(NonCancellable) {
        val opened = Core.call<PostCommentsInput, SessionInput>("comments.open", input).sessionId
        if (isCleared) return@withContext close(opened)
        sessionId?.let(::close)
        generation = Core.generation.value
        sessionId = opened
    }

    private fun close(session: String) = Core.launch("comments.close", SessionInput(session))

    override fun onCleared() {
        isCleared = true
        sessionId?.let(::close)
    }
}

/** The session of a post's comments for [CommentList], null until it is open. It lasts as long as the page. */
@Composable
fun rememberPostComments(input: PostCommentsInput): String? {
    val comments = viewModel(key = "postComments:${input.postId}:${input.commentId}") { PostComments() }
    LaunchedEffect(comments, input) {
        Core.state.collect { state ->
            if (state !is Core.State.Ready || comments.isOpen) return@collect
            try {
                comments.open(input)
            } catch (error: CoreException) {
                Effects.report(error)
            }
        }
    }
    return comments.sessionId
}
