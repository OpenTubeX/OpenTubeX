package org.opentubex.app.items

import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.size
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx

/** The core names the filled bookmark apart, as the registry has both under one name. */
internal fun registryName(coreName: String): String = when (coreName) {
    "bookmark" -> "far:bookmark"
    "bookmark-filled" -> "bookmark"
    else -> coreName
}

/** An icon of a list entry or menu, as `iconName` of src/nativeCore names it. It is 24 dp unless [modifier] sets a size. */
@Composable
fun ItemIcon(name: String, contentDescription: String?, modifier: Modifier = Modifier, tint: Color = LocalContentColor.current) =
    AnyIcon(registryName(name), contentDescription, modifier, tint)

/** An icon of the registry, `emoji:` with an emoji, or `image:` with an address. */
@Composable
fun AnyIcon(name: String, contentDescription: String?, modifier: Modifier = Modifier, tint: Color = LocalContentColor.current) {
    when {
        name.startsWith("image:") -> AsyncImage(name.removePrefix("image:"), contentDescription, modifier.size(24.dp), contentScale = ContentScale.Fit)
        name.startsWith("emoji:") -> BoxWithConstraints(modifier.size(24.dp), Alignment.Center) {
            // As large as the drawn part of an icon, whatever the font size setting says
            val size = with(LocalDensity.current) { (maxWidth / 1.2f).toSp() }
            Text(name.removePrefix("emoji:"), Modifier.unbounded(), maxLines = 1, softWrap = false, style = Otx.type.label.copy(fontSize = size, lineHeight = size, letterSpacing = 0.sp))
        }
        else -> FtIcon(name, contentDescription, modifier, tint)
    }
}

/** Lets an emoji be wider than the icon it stands for. */
private fun Modifier.unbounded() = layout { measurable, constraints ->
    val placeable = measurable.measure(Constraints())
    layout(constraints.constrainedWidth(placeable.width), placeable.height.coerceAtMost(constraints.maxHeight)) { placeable.place((minOf(constraints.maxWidth, placeable.width) - placeable.width) / 2, (minOf(constraints.maxHeight, placeable.height) - placeable.height) / 2) }
}

private fun Constraints.constrainedWidth(width: Int) = width.coerceIn(minWidth, maxWidth)
