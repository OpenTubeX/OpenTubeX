package org.opentubex.app.design

import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.em
import org.opentubex.app.core.t

/** What the core writes where the icon of a length at the playback speed belongs, see src/nativeCore/format/duration.js. */
private const val SPEED_ICON = '\uFFFC'

/**
 * A text with the length of a video. One at the playback speed has an icon and gives way to the [regular] one while a
 * mouse or the focus of keys is on what [interactions] belong to. See FtVideoDuration.vue.
 *
 * @param hovers of the part of it that a mouse has to be on
 */
@Composable
fun DurationText(
    text: String, regular: String?, interactions: InteractionSource, modifier: Modifier = Modifier, color: Color, style: TextStyle,
    hovers: InteractionSource = interactions, maxLines: Int = 1,
) {
    val plain = @Composable { shown: String -> Text(shown, modifier, color, maxLines = maxLines, overflow = TextOverflow.Ellipsis, style = style) }
    if (regular == null) return plain(text)
    val isHovered by hovers.collectIsHoveredAsState()
    if (isHovered || interactions.hasKeyFocus()) return plain(regular)
    val label = t("Settings.Player Settings.Playback Speed")
    Text(
        buildAnnotatedString {
            append(text.substringBefore(SPEED_ICON))
            appendInlineContent("speed", label)
            append(text.substringAfter(SPEED_ICON))
        },
        modifier, color, maxLines = maxLines, overflow = TextOverflow.Ellipsis, style = style,
        inlineContent = mapOf("speed" to InlineTextContent(Placeholder(1.2.em, 1.em, PlaceholderVerticalAlign.TextCenter)) {
            FtIcon("gauge", null, Modifier.requiredSize(iconSizeFor(style.fontSize)), color)
        }),
    )
}
