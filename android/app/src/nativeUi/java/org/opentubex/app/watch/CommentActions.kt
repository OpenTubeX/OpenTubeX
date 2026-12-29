package org.opentubex.app.watch

import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.put
import org.opentubex.app.core.t
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.pressSurface
import org.opentubex.app.items.cards.WrapRow
import org.opentubex.app.shell.PromptButton
import org.opentubex.app.shell.overlays.ShellOverlays

private val SIZE = 11.sp

@Composable
private fun countStyle(): TextStyle = Otx.type.supporting.copy(fontSize = SIZE, lineHeight = TextUnit.Unspecified)

/** The likes of a comment, what the signed-in account can do with it, and whether its creator likes it. */
@Composable
internal fun CommentActions(comments: CommentsUi, comment: Comment, modifier: Modifier = Modifier) {
    if (comment.canRate) return WrapRow(4.dp, modifier) {
        AccountActions(comments, comment)
        if (comment.isHearted) HeartBadge(comment.hearted, Modifier.padding(start = 6.dp, top = 14.dp))
    }
    Row(modifier) {
        val likes = comment.likes
        // The text stands on the line that the badge hangs from.
        if (likes != null) Row(Modifier.padding(top = if (comment.isHearted) 2.dp else 0.dp), Arrangement.spacedBy(2.7.dp), Alignment.CenterVertically) {
            FtIcon("thumbs-up", null, Modifier.size(iconSizeFor(SIZE)))
            Text(likes, maxLines = 1, style = countStyle())
        }
        if (comment.isHearted) HeartBadge(comment.hearted, Modifier.padding(start = 10.dp))
    }
}

@Composable
private fun AccountActions(comments: CommentsUi, comment: Comment) {
    val account = comments.state?.account
    fun rate(rating: String) = comments.run("rate", comment.id) { put("rating", rating) }
    AccountAction(likeIcon("LIKE", comment.rating == "LIKE"), t("YouTube Account.Like"), comment.likes, comment.rating == "LIKE") { rate("LIKE") }
    AccountAction(likeIcon("DISLIKE", comment.rating == "DISLIKE"), t("YouTube Account.Dislike"), null, comment.rating == "DISLIKE") { rate("DISLIKE") }
    val isReplying = account?.replyingTo == comment.id
    AccountAction("reply", t("YouTube Account.Reply"), t("YouTube Account.Reply")) { comments.run("setReplyingTo") { put("commentId", if (isReplying) null else comment.id) } }
    if (!comment.canEdit) return
    val isEditing = account?.editing == comment.id
    // The composer asks for the draft itself.
    AccountAction("pen-to-square", t("YouTube Account.Edit Comment"), null) { comments.run("setEditing") { put("commentId", if (isEditing) null else comment.id) } }
    AccountAction("trash", t("YouTube Account.Delete Comment"), null) {
        ShellOverlays.prompt(t("YouTube Account.Delete Comment Confirmation"), buttons = listOf(
            PromptButton(t("YouTube Account.Delete Comment"), "trash", destructive = true) { comments.run("delete", comment.id) },
            PromptButton(t("Cancel"), "xmark"),
        ))
    }
}

/** @param isOn for the ratings, which keep a state */
@Composable
private fun AccountAction(icon: String, label: String, text: String?, isOn: Boolean? = null, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val height = Otx.window.touchTarget
    val style = PressStyle(Color.Transparent, colors.pressed, colors.pressed, radius = height / 2 * Otx.shapes.roundness, focus = colors.primary, focusContrast = colors.focusContrast)
    Row(
        Modifier
            .heightIn(min = height)
            .pressSurface(interactions, style)
            .clickable(interactions, null, role = Role.Button, onClick = onClick)
            .semantics {
                contentDescription = if (text == null || text == label) label else "$label: $text"
                if (isOn != null) toggleableState = ToggleableState(isOn)
            }
            .padding(horizontal = 8.dp, vertical = 4.dp),
        Arrangement.spacedBy(6.dp),
        Alignment.CenterVertically,
    ) {
        val tint = if (isOn == true) colors.primary else colors.text
        FtIcon(icon, null, Modifier.size(iconSizeFor(SIZE)), tint)
        if (text != null) Text(text, color = tint, maxLines = 1, style = countStyle())
    }
}

/** The creator liked the comment. The badge reaches below its line. */
@Composable
private fun HeartBadge(avatar: String?, modifier: Modifier) {
    val label = t("Comments.Hearted")
    Box(modifier.size(25.dp, 16.dp).semantics { contentDescription = label }) {
        FtAvatar(avatar, 15.dp)
        FtIcon("heart-filled", null, Modifier.offset(7.2.dp, 6.9.dp).size(13.2.dp), Otx.colors.text)
        FtIcon("heart-filled", null, Modifier.offset(8.4.dp, 8.1.dp).size(10.8.dp), Otx.colors.token("red-500", Color(0xFFF44336)))
    }
}
