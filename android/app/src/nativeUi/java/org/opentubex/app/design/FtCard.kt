package org.opentubex.app.design

import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp

/**
 * A card of a page, which the Tally themes' glow shows through.
 *
 * @param onClick makes the whole card a button
 */
@Composable
fun FtCard(
    modifier: Modifier = Modifier,
    padding: PaddingValues = PaddingValues(start = 16.dp * Otx.density, top = 3.dp, end = 16.dp * Otx.density, bottom = 16.dp * Otx.density),
    onClick: (() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val shape = Otx.shapes.medium
    val surface = modifier
        .elevation(Elevation.Card, shape)
        .cardBackground(shape)
        .clip(shape)
    if (onClick == null) return Column(surface.padding(padding), content = content)

    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val radius = 12.dp * Otx.shapes.roundness
    val style = PressStyle(
        Color.Transparent, colors.text.copy(alpha = 0.05f), colors.text.copy(alpha = 0.08f), radius = radius,
        focus = colors.primary, focusContrast = colors.focusContrast,
    )
    Column(
        surface
            .pressSurface(interactions, style)
            .clickable(interactions, indication = null, role = Role.Button, onClick = onClick)
            .padding(padding),
        content = content,
    )
}
