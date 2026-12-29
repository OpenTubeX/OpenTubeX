package org.opentubex.app.shell.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.R
import org.opentubex.app.design.Otx

/**
 * What the shell takes from the design package. MainActivity connects both, so
 * that the shell names each of these in one place.
 */
object ShellDesign {
    /** Draws an icon by its name in src/renderer/icons/iconMap.json, with `prefix:name` for others than `fas`. */
    var icon: (@Composable (name: String, tint: Color, modifier: Modifier) -> Unit)? by mutableStateOf(null)

    /** The app's sign of 25 dp, followed by its name when there is room. */
    var logo: @Composable (showsName: Boolean) -> Unit by mutableStateOf({ _ ->
        Icon(painterResource(R.drawable.ic_stat_opentubex), null, Modifier.size(25.dp), tint = Otx.colors.primary)
    })
}

/**
 * An icon of the interface. [size] is the drawn glyph, which is 1.2 times the
 * font size that the WebView interface gives the same icon.
 *
 * @param label for TalkBack, null for icons next to their text
 */
@Composable
fun ShellIcon(
    name: String,
    modifier: Modifier = Modifier,
    size: Dp = 24.dp,
    tint: Color = LocalContentColor.current,
    label: String? = null,
) {
    Box(modifier.size(size).labeled(label)) {
        ShellDesign.icon?.invoke(name, tint, Modifier.size(size))
    }
}

/** The text styles of the shell's own parts, in the app's font. */
object ShellType {
    val title @Composable @ReadOnlyComposable get() = style(20, 25, FontWeight.Bold)
    val body @Composable @ReadOnlyComposable get() = style(16, 22)
    val label @Composable @ReadOnlyComposable get() = style(14, 20, FontWeight.Medium)
    val supporting @Composable @ReadOnlyComposable get() = style(13, 18)
    val caption @Composable @ReadOnlyComposable get() = style(12, 16, FontWeight.Medium)

    /** Any other size, for labels that have one of their own. */
    @Composable
    @ReadOnlyComposable
    fun style(size: Int, lineHeight: Int, weight: FontWeight = FontWeight.Normal) =
        Otx.type.body.copy(fontSize = size.sp, lineHeight = lineHeight.sp, fontWeight = weight)
}
