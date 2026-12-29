package org.opentubex.app.browse

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.Otx
import org.opentubex.app.design.cardBackground
import org.opentubex.app.items.ErrorMessage
import org.opentubex.app.items.ItemGrid
import org.opentubex.app.items.ItemGridDefaults
import org.opentubex.app.items.ItemKind
import org.opentubex.app.items.PageCard
import org.opentubex.app.items.act
import org.opentubex.app.items.cards.PostCard
import org.opentubex.app.items.coreId
import org.opentubex.app.items.pageGaps
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.items.rememberPageSlice
import org.opentubex.app.model.PageInput
import org.opentubex.app.model.PostComments
import org.opentubex.app.model.PostInput
import org.opentubex.app.model.PostPage
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.pages.PageState

/**
 * The comments below a post, which the area of the watch page draws, as they
 * are the same as those of a video. It sets [content] in Areas.kt.
 */
object PostCommentList {
    /** Draws a post that has loaded and its comments as one list, which starts with the post. In wide windows, the comments are a card of their own. */
    var content: (@Composable (page: PageState, comments: PostComments, isCard: Boolean, post: @Composable () -> Unit) -> Unit)? = null
}

/** One post of a channel with its comments. */
@Composable
fun PostPage(page: PageState) {
    val query = page.route.query
    val input = PostInput(page.coreId(), page.route.segments.getOrElse(1) { "" }, query["authorId"], query["commentId"], page.isIncognito)
    // The page completes its own address with the author, which must not load the post again.
    val state = rememberPageSlice<PostInput, PostPage>("post.page", input, key = "post:${input.postId}")
    val list = rememberItemList(state?.list)
    ReportsLoading(page, state == null || state.loading)
    LaunchedEffect(state?.title) { state?.title?.ifEmpty { null }?.let(page::setTitle) }
    LaunchedEffect(state?.route) { state?.route?.let { if (page.route.fullPath != it) page.navigator.replace(Route(it)) } }
    val comments = state?.comments
    val post = list?.get(0)
    val withComments = PostCommentList.content
    if (withComments != null && comments != null && post != null) {
        val actions = rememberItemActions()
        val isCard = !Otx.window.isNarrow && !LocalShellLayout.current.isTv
        val postAndComments = @Composable {
            withComments(page, comments, isCard) {
                // The text and pictures of a post do not get better from being wider.
                val share = if (Otx.window.width > 768.dp) 0.4f else 1f
                val shape = Otx.shapes.medium
                Box(
                    (if (isCard) Modifier.padding(bottom = 8.dp).clip(shape).cardBackground(shape) else Modifier).fillMaxWidth().padding(ItemGridDefaults.side, 16.dp),
                    Alignment.TopCenter,
                ) { PostCard(post, list.target(post), actions, Modifier.fillMaxWidth(share), isOnItsPage = true) }
            }
        }
        return if (isCard) Box(Modifier.pageGaps().padding(horizontal = 8.dp)) { postAndComments() } else PageCard { postAndComments() }
    }
    PageCard {
        ItemGrid {
            item("top") { Spacer(Modifier.height(16.dp)) }
            val problem = state?.problem
            if (problem == null) list(list, isLoading = state == null || state.loading, kind = ItemKind.Posts)
            else item("problem", "status") {
                if (problem.canRetry) ErrorMessage(problem.message, { act("post.retry", PageInput(page.coreId())) }) else FtStatusMessage(problem.message, icon = problem.icon ?: "circle-exclamation")
            }
        }
    }
}
