package org.opentubex.app.items.cards

import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.HoverTooltip
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.userText

/** With the space that keeps the fills of two neighbors apart */
internal val BUBBLE_SIZE = 128.dp

/**
 * A channel by its picture and name, see FtChannelBubble.vue.
 *
 * @param selected whether it is chosen, null for one that leads to the channel
 * @param onMenu for holding it, or the right button of a mouse
 * @param detail shows under a mouse, as the bubble has no room for it
 * @param platformName and [platformIcon] tell where it is from, for lists that mix YouTube with other platforms
 */
@Composable
internal fun ChannelBubble(
    name: String,
    picture: String?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier.width(BUBBLE_SIZE),
    selected: Boolean? = null,
    onMenu: () -> Unit = {},
    detail: String? = null,
    fallbackIcon: String = "circle-user",
    platformName: String? = null,
    platformIcon: String? = null,
) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val isSelected = selected == true
    val rest = if (isSelected) colors.selected else Color.Transparent
    val style = PressStyle(rest, colors.pressed, colors.pressed, 16.dp * roundness, 12.dp * roundness, focus = colors.primary, focusContrast = colors.focusContrast)
    Column(
        modifier
            .padding(4.dp)
            .fillMaxWidth()
            .pressSurface(interactions, style, isSelected)
            .then(
                if (selected == null) Modifier.clickableLink(interactions, onMenu, onClick = onClick)
                else Modifier.toggleable(selected, interactions, indication = null, role = Role.Checkbox) { onClick() },
            )
            .heightIn(min = BUBBLE_SIZE - 8.dp)
            .padding(10.dp),
        Arrangement.spacedBy(16.dp),
        Alignment.CenterHorizontally,
    ) {
        Box {
            FtAvatar(picture, 50.dp, fallbackIcon = fallbackIcon)
            if (isSelected) Box(Modifier.size(50.dp).background(Color.Black.copy(alpha = 0.5f), CircleShape), Alignment.Center) {
                FtIcon("check", null, Modifier.size(30.dp), Color(0xFFEEEEEE))
            }
            if (platformIcon != null) Box(Modifier.align(Alignment.TopCenter).offset(20.dp, 34.dp).size(22.dp).background(colors.card, CircleShape), Alignment.Center) {
                FtIcon(platformIcon, platformName, Modifier.size(14.dp), colors.text)
            }
            if (detail != null) HoverTooltip("$name\n$detail", interactions)
        }
        Text(
            name, color = if (isSelected) colors.onSelected else colors.text, maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center,
            style = Otx.type.caption.copy(fontSize = 13.sp).userText(),
        )
    }
}
