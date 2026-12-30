package org.opentubex.app.items

import androidx.compose.material3.LocalContentColor
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import org.opentubex.app.design.FtIcon

/** The core names the filled bookmark apart, as the registry has both under one name. */
internal fun registryName(coreName: String): String = when (coreName) {
    "bookmark" -> "far:bookmark"
    "bookmark-filled" -> "bookmark"
    else -> coreName
}

/** An icon of a list entry or menu, as `iconName` of src/nativeCore names it. It is 24 dp unless [modifier] sets a size. */
@Composable
fun ItemIcon(name: String, contentDescription: String?, modifier: Modifier = Modifier, tint: Color = LocalContentColor.current) =
    FtIcon(registryName(name), contentDescription, modifier, tint)
