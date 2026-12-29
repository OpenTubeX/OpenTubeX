package org.opentubex.app.shell.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import org.opentubex.app.design.ControlFillScope
import org.opentubex.app.design.Otx
import org.opentubex.app.items.cards.ItemImage
import org.opentubex.app.items.cards.drawProgress
import org.opentubex.app.shell.ShellProfile

/**
 * A video's thumbnail with the user's settings for them.
 *
 * @param progress the share that was watched, for the line along the bottom edge
 */
@Composable
internal fun ShellThumbnail(
    url: String?,
    modifier: Modifier = Modifier,
    shape: Shape = Otx.shapes.small,
    fallbackIcon: String? = null,
    progress: Float = 0f,
    overlay: @Composable BoxScope.() -> Unit = {},
) {
    val line = Otx.colors.primary
    val roundness = roundness()
    Box(
        modifier.aspectRatio(16f / 9f).clip(shape).background(Otx.colors.cardInset).drawWithContent {
            drawContent()
            if (progress > 0f) drawProgress(progress, 8.dp.toPx() * roundness, line)
        },
    ) {
        ItemImage(url, Modifier.matchParentSize(), fallbackIcon = fallbackIcon, fallbackSize = 24.dp)
        overlay()
    }
}

/**
 * A picture that falls back to an icon, such as the avatar of a pinned channel or a tab.
 *
 * @param subject what the picture belongs to. The picture stays until the next one of the same subject has loaded or failed.
 */
@Composable
fun ShellPicture(
    url: String?,
    icon: String?,
    size: Dp,
    modifier: Modifier = Modifier,
    shape: Shape = CircleShape,
    tint: Color = Otx.colors.textSecondary,
    subject: String? = null,
    iconSize: Dp = minOf(size, 24.dp),
) {
    var failed by remember(url) { mutableStateOf(false) }
    var previous by remember(subject ?: url) { mutableStateOf<Painter?>(null) }
    Box(modifier.size(size), contentAlignment = Alignment.Center) {
        if (url != null && !failed) {
            AsyncImage(
                url, null, Modifier.fillMaxSize().clip(shape), placeholder = previous,
                onSuccess = { previous = it.painter }, onError = { failed = true }, contentScale = ContentScale.Crop,
            )
        } else if (icon != null) ShellIcon(icon, size = iconSize, tint = tint)
    }
}

/** A CSS color of the shared store: a hex value, or `var(--token)` of the theme. */
@Composable
internal fun parseColor(value: String, otherwise: Color): Color {
    val token = value.removePrefix("var(--").removeSuffix(")")
    if (token != value) return Otx.colors.token(token, otherwise)
    return remember(value) { parseHexColor(value) } ?: otherwise
}

internal fun parseHexColor(value: String): Color? {
    val digits = value.removePrefix("#").takeIf { it != value } ?: return null
    val full = when (digits.length) {
        3, 4 -> digits.map { "$it$it" }.joinToString("")
        6, 8 -> digits
        else -> return null
    }
    val number = full.toLongOrNull(16) ?: return null
    // CSS puts the opacity last.
    return if (full.length == 6) Color(0xFF000000 or number) else Color((number shr 8) or ((number and 0xFF) shl 24))
}

/** The round picture of a profile: an image, emoji or icon it chose, or its first letter. */
@Composable
fun ProfilePicture(profile: ShellProfile, size: Dp, modifier: Modifier = Modifier, iconSize: Dp = size * 0.6f) = ControlFillScope {
    val content = parseColor(profile.foreground, Otx.colors.onPrimary)
    Box(modifier.size(size).clip(CircleShape).background(parseColor(profile.background, Otx.colors.primary)), contentAlignment = Alignment.Center) {
        val fontSize = with(LocalDensity.current) { (iconSize / 1.2f).toSp() }
        when {
            profile.image != null -> AsyncImage(profile.image, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            profile.icon != null -> ShellIcon(profile.icon, size = iconSize, tint = content)
            else -> Text(profile.emoji ?: profile.initial, color = content, style = Otx.type.label.copy(fontSize = fontSize, fontWeight = FontWeight.Bold))
        }
    }
}
