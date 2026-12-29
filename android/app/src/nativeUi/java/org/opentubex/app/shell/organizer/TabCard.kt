package org.opentubex.app.shell.organizer

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.ceil
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.ControlFillScope
import org.opentubex.app.design.FtClampedText
import org.opentubex.app.design.Otx
import org.opentubex.app.design.hyphenated
import org.opentubex.app.design.lineWidth
import org.opentubex.app.shell.TabDetails
import org.opentubex.app.shell.bars.Loader
import org.opentubex.app.shell.tabs.Tab
import org.opentubex.app.shell.tabs.pageIcon
import org.opentubex.app.shell.tabs.shownTitle
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellIconButton
import org.opentubex.app.shell.ui.ShellMotion
import org.opentubex.app.shell.ui.ShellPicture
import org.opentubex.app.shell.ui.ShellThumbnail
import org.opentubex.app.shell.ui.ShellType
import org.opentubex.app.shell.ui.roundness

/** The picture on a card: the page as it looked, or else the video, the channel, or an icon for the page. */
@Composable
internal fun TabPicture(route: String, details: TabDetails?, image: ImageBitmap?, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().aspectRatio(16f / 9f).background(Otx.colors.background), contentAlignment = Alignment.Center) {
        when {
            image != null -> Image(image, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop, alignment = Alignment.TopCenter)
            details?.thumbnail != null -> ShellThumbnail(details.thumbnail, Modifier.fillMaxSize(), RoundedCornerShape(0.dp))
            else -> ShellPicture(
                details?.avatar, pageIcon(route) ?: details?.icon ?: "display", 48.dp,
                if (details?.avatar == null) Modifier else Modifier.fillMaxWidth(0.4f).aspectRatio(1f), subject = details?.subject, iconSize = 48.dp,
            )
        }
    }
}

@Composable
internal fun OrganizerCard(
    tab: Tab,
    details: TabDetails?,
    isActive: Boolean,
    /** Null while tabs are not being selected. */
    isSelected: Boolean?,
    isHeld: Boolean,
    onClose: (() -> Unit)?,
    picture: Modifier,
    modifier: Modifier = Modifier,
) {
    val colors = Otx.colors
    val corner by animateDpAsState((if (isSelected == true) 28.dp else 12.dp) * roundness(), ShellMotion.defaultSpatial(), label = "corner")
    val shape = RoundedCornerShape(corner.coerceAtLeast(0.dp))
    val showsIcons by rememberSetting("showTabIcons", true)
    Box(modifier) {
        Column(
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(if (isSelected == true) colors.selected else if (isActive) colors.pressed else colors.card)
                .border(lineWidth(2.dp), if (isActive || isSelected == true || isHeld) colors.primary else colors.border, shape)
                .padding(2.dp)
                .alpha(if (tab.isUnloaded) 0.6f else 1f),
        ) {
            Box(picture) {
                TabPicture(tab.entry.route, details, TabPreviews.get(tab))
                if (tab.isPinned) Box(
                    Modifier.align(Alignment.BottomEnd).padding(8.dp).size(26.dp).background(colors.card, CircleShape),
                    contentAlignment = Alignment.Center,
                ) { ShellIcon("thumbtack", size = 16.8.dp) }
            }
            TabTitle(tab.shownTitle(), endPadding = 48.dp) { TabMarks(tab, details, showsIcons) }
        }
        if (onClose != null) ShellIconButton("xmark", t("Tab Organizer.Close Tab", "title" to tab.shownTitle()), onClose, Modifier.align(Alignment.BottomEnd).padding(end = 2.dp, bottom = 6.dp), iconSize = 16.dp, tooltip = t("Close Tab"))
        val check = Modifier.align(Alignment.BottomEnd).padding(end = 14.dp, bottom = 18.dp).size(24.dp)
        if (isSelected == false) Box(check.border(lineWidth(2.dp), colors.textSecondary, CircleShape))
        else if (isSelected == true) ControlFillScope {
            Box(check.background(Otx.colors.primary, CircleShape), contentAlignment = Alignment.Center) { ShellIcon("check", size = 14.4.dp, tint = Otx.colors.onPrimary) }
        }
    }
}

@Composable
internal fun TabTitle(title: String, endPadding: Dp, marks: @Composable () -> Unit) {
    // Lines are whole pixels high, and a second one that does not fit entirely would not show at all.
    val lines = with(LocalDensity.current) { (ceil(19.sp.toPx()) * 2).toDp() }
    Row(
        Modifier.padding(start = 8.dp, top = 8.dp, bottom = 8.dp, end = endPadding).height(lines),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        marks()
        FtClampedText(title, style = ShellType.style(14, 19).hyphenated())
    }
}

/** The small signs before a tab's title: loading or its channel, pinned in the strip, incognito, playing, and unloaded by the app. */
@Composable
internal fun TabMarks(tab: Tab, details: TabDetails?, showsIcons: Boolean, isInStrip: Boolean = false) {
    val icon = pageIcon(tab.entry.route) ?: details?.icon
    if (tab.isLoading) Loader()
    else if (showsIcons && (details?.avatar != null || icon != null)) ShellPicture(details?.avatar, icon, if (isInStrip) 18.dp else 16.dp, subject = details?.subject)
    val marks = listOfNotNull(
        ("thumbtack" to null).takeIf { isInStrip && tab.isPinned },
        ("user-secret" to t("Incognito Tab")).takeIf { tab.isIncognito },
        ("play" to t("Tab Organizer.Playing")).takeIf { tab.isPlaying },
        ("memory" to t("Automatically unloaded to free memory")).takeIf { tab.isUnloaded && tab.automaticallyUnloaded },
    )
    if (marks.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { for ((mark, label) in marks) ShellIcon(mark, size = 16.dp, tint = if (isInStrip) LocalContentColor.current else Otx.colors.textSecondary, label = label) }
}

/** Follows a finger that swipes a card away. */
internal fun Modifier.swipedBy(offset: () -> Float): Modifier = graphicsLayer {
    translationX = offset()
    alpha = maxOf(0.25f, 1f - kotlin.math.abs(offset()) / size.width.coerceAtLeast(1f))
}
