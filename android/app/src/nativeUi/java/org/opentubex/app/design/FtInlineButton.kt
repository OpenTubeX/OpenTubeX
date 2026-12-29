package org.opentubex.app.design

import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.size
import androidx.compose.material3.LocalContentColor
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * A small button in a line of text, such as the one that resets a setting. It
 * reacts to touches around it too, but takes only the room of its icon.
 */
@Composable
fun FtInlineButton(
    icon: String,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    tint: Color = LocalContentColor.current,
    size: Dp = 24.dp,
    iconSize: Dp = 19.dp,
    interactions: MutableInteractionSource = remember { MutableInteractionSource() },
    content: @Composable BoxScope.() -> Unit = {},
) {
    val colors = Otx.colors
    val style = remember(colors, size) {
        PressStyle(Color.Transparent, colors.text.copy(alpha = 0.08f), colors.text.copy(alpha = 0.1f), radius = size, focus = colors.primary)
    }
    Box(
        modifier
            .size(size)
            .pressSurface(interactions, style)
            .clickable(interactions, indication = null, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        Alignment.Center,
    ) {
        FtIcon(icon, null, Modifier.size(iconSize), tint)
        content()
    }
}
