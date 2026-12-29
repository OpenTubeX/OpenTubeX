package org.opentubex.app.design

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import org.opentubex.app.core.t

/** The dot of something new without a number. */
@Composable
fun FtDotBadge(modifier: Modifier = Modifier) = Box(modifier.size(8.dp).background(Otx.colors.primary, CircleShape))

/**
 * A channel's name with its badges. They follow the last character, and wrap
 * with it.
 *
 * @param subscribedLabel says that the user follows the channel, or null if not
 */
@Composable
fun FtChannelName(
    name: String,
    modifier: Modifier = Modifier,
    isVerified: Boolean = false,
    isArtist: Boolean = false,
    subscribedLabel: String? = null,
    color: Color = LocalContentColor.current,
    style: TextStyle = LocalTextStyle.current.userText(),
    maxLines: Int = 1,
) {
    if (!isVerified && !isArtist && subscribedLabel == null) return Text(name, modifier, color, maxLines = maxLines, overflow = TextOverflow.Ellipsis, style = style)
    val badges = buildList {
        if (isArtist) add("verified-artist" to t("Channel.Official Artist Channel")) else if (isVerified) add("verified" to t("Channel.Verified"))
        if (subscribedLabel != null) add("user-check-filled" to subscribedLabel)
    }
    val gap = with(LocalDensity.current) { (style.fontSize * 0.284f).toDp() }
    Text(
        buildAnnotatedString {
            append(name)
            for ((icon, label) in badges) {
                // Keeps the badge on the line of the name's end
                append('\u2060')
                appendInlineContent(icon, label)
            }
        },
        modifier, color, maxLines = maxLines, overflow = TextOverflow.Ellipsis, style = style,
        inlineContent = badges.associate { (icon, label) ->
            icon to InlineTextContent(Placeholder(1.24.em, 0.84.em, PlaceholderVerticalAlign.TextCenter)) {
                FtIcon(icon, label, Modifier.padding(start = gap).alpha(0.75f), color)
            }
        },
    )
}
