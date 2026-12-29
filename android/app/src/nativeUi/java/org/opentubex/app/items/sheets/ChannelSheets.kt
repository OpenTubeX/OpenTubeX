package org.opentubex.app.items.sheets

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.focusRing
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.scrollsWithBar
import org.opentubex.app.design.userText
import org.opentubex.app.items.SubscribeButton
import org.opentubex.app.items.cards.clickableLink
import org.opentubex.app.items.pageLink
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.items.showSheet
import org.opentubex.app.model.ListItem
import org.opentubex.app.model.StreamTogether
import org.opentubex.app.shell.MenuEntry
import org.opentubex.app.shell.Navigator
import org.opentubex.app.shell.PagePreview
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.Toast
import org.opentubex.app.shell.overlays.PromptPlace
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.overlays.promptInset

@Serializable
private data class CollaborationInput(val videoId: String)

/** A channel of a video that several made. */
@Serializable
internal data class Collaborator(val id: String, val name: String, val detail: String? = null, val avatar: String? = null, val route: String? = null)

/** Looks up who made a video together, and lists them, or opens the channel when it is only one. */
internal fun showCollaborators(videoId: String, navigator: Navigator) {
    Core.scope.launch {
        val channels = try {
            Core.call<CollaborationInput, List<Collaborator>>("item.channels", CollaborationInput(videoId))
        } catch (error: CoreException) {
            emptyList()
        }
        withContext(Dispatchers.Main) {
            when {
                channels.isEmpty() -> ShellOverlays.toast(Toast(t("Video.Failed to load collaborators"), "circle-exclamation", isImportant = true))
                channels.size == 1 && channels[0].route != null -> navigator.open(channels[0])
                else -> showCollaborators(channels, navigator)
            }
        }
    }
}

/** Lists channels that made a video together, which the caller knows already. */
internal fun showCollaborators(channels: List<Collaborator>, navigator: Navigator) {
    showSheet(null, prompt = PromptPlace(520.dp)) { close ->
        Text(t("Video.Collaborators"), Modifier.padding(start = promptInset, top = promptInset - 12.dp, end = promptInset, bottom = 12.dp).semantics { heading() }, style = Otx.type.dialogTitle.copy(fontSize = 22.sp, lineHeight = 28.sp))
        val actions = rememberItemActions(navigator, onPick = close)
        CollaboratorList(channels, { channel -> channel.route?.let { actions.openLinkMenu(pageLink(it, channel.name, channel.avatar)) } }) { close(); navigator.open(it) }
    }
}

private fun Navigator.open(channel: Collaborator) {
    if (channel.route != null) open(Route(channel.route), PagePreview(channel.name, avatar = channel.avatar))
}

/** The channels form one group: large outer corners, tight inner ones. */
@Composable
private fun CollaboratorList(channels: List<Collaborator>, onMenu: (Collaborator) -> Unit, onOpen: (Collaborator) -> Unit) = Column(
    Modifier.padding(horizontal = promptInset),
    Arrangement.spacedBy(2.dp),
) {
    val outer = 20.dp * Otx.shapes.roundness
    val inner = 4.dp * Otx.shapes.roundness
    channels.forEachIndexed { index, channel ->
        val top = if (index == 0) outer else inner
        val bottom = if (index == channels.lastIndex) outer else inner
        CollaboratorRow(Modifier.fillMaxWidth().background(Otx.colors.cardInset, RoundedCornerShape(top, top, bottom, bottom)).padding(horizontal = 12.dp, vertical = 10.dp)) {
            val interactions = remember { MutableInteractionSource() }
            Row(
                if (channel.route == null) Modifier else Modifier.focusRing(interactions, outset = 4.dp).clickableLink(interactions, { onMenu(channel) }) { onOpen(channel) },
                Arrangement.spacedBy(12.dp),
                Alignment.CenterVertically,
            ) {
                FtAvatar(channel.avatar, 40.dp)
                Column {
                    Text(channel.name, style = Otx.type.body.copy(fontWeight = FontWeight.SemiBold, lineHeight = 20.5.sp).userText())
                    channel.detail?.let { Text(it, color = Otx.colors.textTertiary, style = Otx.type.supporting.copy(lineHeight = 18.sp).userText()) }
                }
            }
            Box(Modifier.padding(5.dp)) { SubscribeButton(channel.id, channel.name, thumbnail = channel.avatar) }
        }
    }
}

/**
 * Places the channel and its button at both ends of a row, or the button below, also at the end, where they don't fit
 * beside each other. A FlowRow would ask for the intrinsic width of the button, which has none as it adapts to its space.
 */
@Composable
private fun CollaboratorRow(modifier: Modifier, content: @Composable () -> Unit) = Layout(content, modifier) { measurables, constraints ->
    val (channel, button) = measurables.map { it.measure(constraints.copy(minWidth = 0, minHeight = 0)) }
    val isBeside = channel.width + 16.dp.roundToPx() + button.width <= constraints.maxWidth
    val height = if (isBeside) maxOf(channel.height, button.height) else channel.height + 8.dp.roundToPx() + button.height
    layout(constraints.maxWidth, height) {
        channel.placeRelative(0, if (isBeside) (height - channel.height) / 2 else 0)
        button.placeRelative(constraints.maxWidth - button.width, if (isBeside) (height - button.height) / 2 else height - button.height)
    }
}

/** The channels that stream together, and how many watch them. */
internal fun showStreamTogether(together: StreamTogether, navigator: Navigator) {
    showSheet(t("Video.Stream Together.Title")) { close ->
        val actions = rememberItemActions(navigator, onPick = close)
        Column(Modifier.weight(1f, fill = false).scrollsWithBar().padding(horizontal = 16.dp)) {
            val small = Otx.type.supporting.copy(fontSize = 13.sp)
            together.summary?.let {
                Row(Modifier.padding(start = 8.dp, bottom = 8.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                    FtIcon("users", null, Modifier.size(iconSizeFor(13.sp)), Otx.colors.textSecondary)
                    Text(it, color = Otx.colors.textSecondary, style = small)
                }
            }
            for (channel in together.channels) SheetRow(
                onClick = channel.route?.let { route -> { close(); navigator.open(Route(route), PagePreview(channel.name, avatar = channel.avatar)) } },
                onMenu = channel.route?.let { route -> { actions.openLinkMenu(pageLink(route, channel.name, channel.avatar)) } },
            ) {
                FtAvatar(channel.avatar, 28.dp)
                Text(channel.name, Modifier.weight(1f), style = Otx.type.body.copy(fontWeight = FontWeight.Medium).userText())
                channel.viewers?.let { Text(it, color = Otx.colors.textSecondary, maxLines = 1, style = small) }
            }
        }
    }
}

/** What an item of another site was about over time. Choosing one starts there. */
internal fun showChapters(item: ListItem, navigator: Navigator) = ShellOverlays.menu(
    t("Chapters.Chapters"),
    item.chapters.map { chapter ->
        MenuEntry(chapter.title, chapter.icon, detail = chapter.detail, image = chapter.image) {
            chapter.route?.let { navigator.open(Route(it), PagePreview(item.title, item.thumbnail)) }
        }
    },
)

/**
 * A row of a sheet that can be pressed.
 *
 * @param onMenu for one that is a link
 */
@Composable
internal fun SheetRow(
    onClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
    isEnabled: Boolean = true,
    isSelected: Boolean = false,
    minHeight: Dp = 48.dp,
    padding: PaddingValues = PaddingValues(12.dp, 8.dp),
    onMenu: (() -> Unit)? = null,
    content: @Composable androidx.compose.foundation.layout.RowScope.() -> Unit,
) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val rest = if (isSelected) colors.selected else androidx.compose.ui.graphics.Color.Transparent
    val style = PressStyle(
        rest, if (isSelected) rest else colors.pressed, if (isSelected) rest else colors.pressed,
        radius = 12.dp * roundness, pressedRadius = 4.dp * roundness, focus = colors.primary, focusContrast = colors.focusContrast,
    )
    Row(
        modifier
            .fillMaxWidth()
            .pressSurface(interactions, style, state = isSelected)
            .then(if (onClick == null) Modifier else if (onMenu != null) Modifier.clickableLink(interactions, onMenu, onClick = onClick) else Modifier.clickable(interactions, indication = null, enabled = isEnabled, role = Role.Button, onClick = onClick))
            .heightIn(min = minHeight)
            .padding(padding),
        Arrangement.spacedBy(12.dp),
        Alignment.CenterVertically,
        content,
    )
}
