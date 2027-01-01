package org.opentubex.app.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.browse.HeaderTabs
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.*
import org.opentubex.app.design.BoxWithConstraints
import org.opentubex.app.design.ControlFillScope
import org.opentubex.app.design.lineWidth
import org.opentubex.app.model.Tab as PageTab
import org.opentubex.app.player.engine.session.MediaAction
import org.opentubex.app.player.engine.session.MediaButtons
import org.opentubex.app.player.stage.CenteredBarButtons

// Drawings of the parts of the app that the customizers change, in the colors
// of the theme. They say nothing to screen readers, which read the lists.

/** How many items the bar at the bottom has before More. */
private const val BAR_ITEMS = 4
private val VIDEO_TEXT = Color.White

/** Something that keeps its proportions, as large as fits. Inside, it is [width] wide, whatever it shrinks to. */
@Composable
private fun Fitted(ratio: Float, width: Dp, modifier: Modifier, shape: Shape, content: @Composable BoxScope.() -> Unit) = BoxWithConstraints(modifier.clearAndSetSemantics { }, Alignment.Center) {
    val shown = minOf(maxWidth, maxHeight * ratio)
    val scale = shown / width
    Box(Modifier.size(shown, shown / ratio).clip(shape)) {
        CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density * scale, 1f)) { Box(Modifier.fillMaxSize(), content = content) }
    }
}

/** A video in a list, before it has loaded. */
@Composable
private fun PreviewCard(modifier: Modifier) = Column(modifier, Arrangement.spacedBy(6.dp)) {
    Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).background(Otx.colors.cardInset, Otx.shapes.medium))
    Box(Modifier.fillMaxWidth().height(10.dp).background(Otx.colors.cardInset, Otx.shapes.corner(5.dp)))
    Box(Modifier.fillMaxWidth(0.6f).height(10.dp).background(Otx.colors.cardInset, Otx.shapes.corner(5.dp)))
}

/** The app on a phone, or with a [usesRail] at the width of a common window, scaled down to fit. */
@Composable
internal fun NavigationPreview(items: List<OrderedItem>, usesRail: Boolean, modifier: Modifier) = BoxWithConstraints(modifier.clearAndSetSemantics { }, Alignment.TopCenter) {
    val labels by rememberSetting("navigationBarLabels", "all")
    val floating by rememberSetting("floatingNavigationBar", false)
    val hidesRailLabels by rememberSetting("hideLabelsSideBar", false)
    if (!usesRail) {
        val frame = Otx.shapes.extraLarge
        val barHeight = if (labels == "none") 48.dp else 60.dp
        Box(Modifier.width(minOf(maxWidth, 320.dp)).fillMaxHeight().clip(frame).background(Otx.colors.background).border(6.dp, Otx.colors.divider, frame).padding(6.dp)) {
            Column {
                PreviewHeader(isPhone = true)
                PreviewPage(columns = 1, Modifier.weight(1f))
                if (!floating) Box(Modifier.fillMaxWidth().height(barHeight).background(Otx.colors.navigation)) { PreviewBar(items, labels, Modifier.fillMaxSize().padding(horizontal = 4.dp)) }
            }
            if (floating) Box(
                Modifier.align(Alignment.BottomCenter).padding(start = 12.dp, end = 12.dp, bottom = 12.dp).height(barHeight).clip(Otx.shapes.corner(barHeight / 2)).background(Otx.colors.navigation),
            ) { PreviewBar(items, labels, Modifier.fillMaxHeight().padding(horizontal = 8.dp)) }
        }
        return@BoxWithConstraints
    }
    val density = LocalDensity.current
    CompositionLocalProvider(LocalDensity provides Density(density.density * minOf(1f, maxWidth / 1000.dp), density.fontScale)) {
        Column(Modifier.fillMaxSize().clip(Otx.shapes.medium).background(Otx.colors.background).border(lineWidth(1.dp), Otx.colors.divider, Otx.shapes.medium)) {
            PreviewHeader(isPhone = false)
            Row(Modifier.weight(1f)) {
                PreviewRail(items, showsLabels = !hidesRailLabels)
                PreviewPage(columns = 5, Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun PreviewHeader(isPhone: Boolean) = Row(
    Modifier.fillMaxWidth().height(56.dp).background(Otx.colors.card).padding(horizontal = 16.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically,
) {
    val history by rememberSetting("phoneHistoryButtons", "none")
    if (!isPhone) FtIcon("bars", null, Modifier.size(24.dp))
    if (isPhone && history == "both") FtIcon("arrow-left", null, Modifier.size(24.dp))
    if (isPhone && history != "none") FtIcon("arrow-right", null, Modifier.size(24.dp))
    // Like the header on a narrow phone, the arrows leave room only for the mark.
    if (!isPhone || history == "none") FtLogoFull(Modifier.width(130.dp)) else LogoMark(Modifier.size(38.dp))
    if (isPhone) {
        Spacer(Modifier.weight(1f))
        FtIcon("magnifying-glass", null, Modifier.size(19.2.dp), Otx.colors.textSecondary)
    } else {
        Row(Modifier.weight(1f).height(36.dp).background(Otx.colors.searchBar, Otx.shapes.corner(18.dp)).padding(horizontal = 12.dp), Arrangement.End, Alignment.CenterVertically) {
            FtIcon("magnifying-glass", null, Modifier.size(19.2.dp), Otx.colors.textSecondary)
        }
    }
    ControlFillScope { Box(Modifier.size(36.dp).background(Otx.colors.primary, CircleShape), Alignment.Center) { FtIcon("circle-user", null, Modifier.size(24.dp), Otx.colors.onPrimary) } }
}

@Composable
private fun PreviewPage(columns: Int, modifier: Modifier, rows: Int = if (columns == 1) 2 else 3, padding: Dp = 16.dp) = Column(modifier.clipToBounds().wrapContentHeight(Alignment.Top, unbounded = true).padding(padding), Arrangement.spacedBy(16.dp)) {
    repeat(rows) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            repeat(columns) {
                PreviewCard(Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun PreviewBar(items: List<OrderedItem>, labels: String, modifier: Modifier) = Row(modifier, Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
    // The rest is behind More, unless that would hold a single item.
    val shown = if (items.size <= BAR_ITEMS + 1) items else items.take(BAR_ITEMS)
    shown.forEachIndexed { index, item -> PreviewItem(t("Mobile Navigation.${item.id}"), item.icon, index == 0, labels == "all" || labels == "active" && index == 0, Modifier.weight(1f)) }
    if (shown.size < items.size) PreviewItem(t("More"), "ellipsis", isActive = false, showsLabel = labels == "all", Modifier.weight(1f))
}

@Composable
private fun PreviewRail(items: List<OrderedItem>, showsLabels: Boolean) {
    val hidesChannels by rememberSetting("hideActiveSubscriptions", false)
    Column(
        Modifier.width(if (showsLabels) 104.dp else 50.dp).fillMaxHeight().background(Otx.colors.navigation).clipToBounds().wrapContentHeight(Alignment.Top, unbounded = true).padding(top = 10.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        items.forEachIndexed { index, item -> PreviewItem(item.label, item.icon, index == 0, showsLabels, Modifier.padding(4.dp, 6.dp), maxLines = 2) }
        Box(Modifier.padding(12.dp).fillMaxWidth().height(lineWidth()).background(Otx.colors.border))
        if (!hidesChannels) repeat(4) { Box(Modifier.padding(vertical = 5.dp).size(35.dp).background(Otx.colors.cardInset, CircleShape)) }
    }
}

@Composable
private fun PreviewItem(label: String, icon: String?, isActive: Boolean, showsLabel: Boolean, modifier: Modifier = Modifier, maxLines: Int = 1) =
    Column(modifier, Arrangement.spacedBy(4.dp), Alignment.CenterHorizontally) {
        val color = if (isActive) Otx.colors.primary else Otx.colors.text
        Box(Modifier.widthIn(max = 64.dp).fillMaxWidth().height(32.dp).background(if (isActive) Otx.colors.primary.copy(alpha = 0.2f) else Color.Transparent, Otx.shapes.full), Alignment.Center) {
            if (icon != null) FtIcon(icon, null, Modifier.size(28.8.dp), color)
        }
        if (showsLabel) Text(
            label, color = Otx.colors.text, maxLines = maxLines, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center,
            style = Otx.type.captionStrong.copy(fontWeight = if (isActive) FontWeight.Bold else FontWeight.Medium),
        )
    }

@Composable
internal fun SubscriptionTabsPreview(tabs: List<OrderedItem>, modifier: Modifier) = BoxWithConstraints(
    modifier.clip(Otx.shapes.medium).background(Otx.colors.card).border(lineWidth(1.dp), Otx.colors.divider, Otx.shapes.medium).clearAndSetSemantics { },
) {
    val columns = ((maxWidth - 20.dp) / 152.dp).toInt().coerceAtLeast(1)
    Column {
        Column(Modifier.padding(start = 16.dp, top = 16.dp, end = 16.dp), Arrangement.spacedBy(12.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                FtIcon("subscriptions", null, Modifier.size(24.dp))
                Text(t("Subscriptions.Subscriptions"), style = Otx.type.field.copy(fontSize = 20.sp, lineHeight = 26.sp, fontWeight = FontWeight.SemiBold))
            }
            val shown = tabs.filterNot { it.turnedOff }
            HeaderTabs(shown.map { PageTab(it.id, it.label, it.icon) }, shown.firstOrNull()?.id, {}, Modifier.inert())
        }
        PreviewPage(columns, Modifier.weight(1f), rows = 6 / columns.coerceAtMost(6))
    }
}

/** A sky with a sun behind hills, as a video that belongs to nobody. */
internal fun Modifier.exampleVideo(): Modifier = clipToBounds().drawBehind {
    val picture = Size(size.width, size.width * 9 / 16)
    translate(top = (size.height - picture.height) / 2) {
        fun part(x: Float, y: Float) = Offset(picture.width * x, picture.height * y)
        // Longer than the picture, as some places are higher than that.
        drawRect(Brush.verticalGradient(0f to Color(0xFF3A4D6B), 0.62f to Color(0xFFC98A6B), 1f to Color(0xFFE8B48A), endY = picture.height), Offset(0f, -size.height), Size(size.width, size.height * 3))
        val sun = part(0.71f, 0.22f) + Offset(0f, picture.width * 0.13f)
        // Without a size, a gradient of CSS reaches to the corners of the box.
        val glow = picture.width * 0.13f * 1.4142f
        drawCircle(Brush.radialGradient(0f to Color(0xFFFFE2A8), 0.45f to Color(0xFFFFC26E), 0.7f to Color(0x00FFC26E), center = sun, radius = glow), glow, sun)
        fun hill(color: Color, left: Float, width: Float, below: Float) {
            val shape = Size(picture.width * width, picture.width * width / 3)
            val start = Offset(picture.width * left, picture.height * (1 + below) - shape.height)
            drawOval(color, start, shape)
            drawRect(color, start + Offset(0f, shape.height / 2), Size(shape.width, size.height))
        }
        hill(Color(0xFF4A5873), 0.4f, 0.8f, 0.06f)
        hill(Color(0xFF2C3A4F), -0.1f, 0.9f, 0.12f)
    }
}

/** The width of the window that the preview of the floating player shrinks. */
private val WINDOW_WIDTH = 800.dp

@Composable
internal fun MiniPlayerPreview(buttons: List<OrderedItem>, shownParts: Set<String>, floating: Boolean, modifier: Modifier) {
    val title = t("Settings.Interface Customizer.Example Video Title").takeIf { "title" in shownParts }
    if (!floating) return Box(modifier.clearAndSetSemantics { }, Alignment.TopCenter) {
        val frame = Otx.shapes.extraLarge
        // A low preview leaves out the navigation, and the top of a player that is still too high, so that the buttons always show.
        BoxWithConstraints(Modifier.widthIn(max = 320.dp).fillMaxSize().clip(frame).background(Otx.colors.background).border(6.dp, Otx.colors.divider, frame).padding(6.dp).clipToBounds()) {
            val showsNavigation = maxHeight >= 200.dp
            Column(Modifier.fillMaxSize()) {
                PreviewPage(columns = 1, Modifier.weight(1f))
                // As on a phone of this width, so that the buttons fit around play/pause like they do there. The bar keeps its direction.
                val scale = minOf(1f, this@BoxWithConstraints.maxWidth / 360.dp)
                val density = LocalDensity.current
                CompositionLocalProvider(LocalDensity provides Density(density.density * scale, density.fontScale), LocalLayoutDirection provides LayoutDirection.Ltr) {
                    Box(Modifier.wrapContentHeight(Alignment.Bottom, unbounded = true)) { PreviewMiniBar(buttons, title) }
                }
                if (showsNavigation) Row(Modifier.fillMaxWidth().height(60.dp).background(Otx.colors.navigation), Arrangement.SpaceAround, Alignment.CenterVertically) {
                    repeat(4) { Box(Modifier.size(24.dp).background(Otx.colors.text.copy(alpha = 0.15f), CircleShape)) }
                }
            }
        }
    }
    Fitted(1.6f, WINDOW_WIDTH, modifier, Otx.shapes.medium) {
        Box(Modifier.fillMaxSize().background(Otx.colors.background).border(lineWidth(1.dp), Otx.colors.divider, Otx.shapes.medium)) {
            PreviewPage(columns = 3, Modifier.fillMaxSize(), rows = 2, padding = 24.dp)
            Box(Modifier.align(Alignment.BottomEnd).padding(16.dp).width(320.dp).aspectRatio(16f / 9f).shadow(8.dp, Otx.shapes.medium).clip(Otx.shapes.medium).exampleVideo()) {
                Box(Modifier.align(Alignment.TopCenter).padding(top = 6.dp).size(32.dp, 4.dp).background(VIDEO_TEXT.copy(alpha = 0.7f), Otx.shapes.full))
                Box(Modifier.align(Alignment.TopEnd).padding(8.dp)) { MiniButton("angle-up", 26.dp, 14.4.dp, CircleShape) }
                if (title != null) Text(
                    title, Modifier.align(Alignment.BottomStart).padding(start = 8.dp, end = 8.dp, bottom = 66.dp).background(Color.Black.copy(alpha = 0.55f), Otx.shapes.full).padding(10.dp, 4.dp),
                    VIDEO_TEXT, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.label.copy(fontSize = 13.sp, lineHeight = 17.sp, fontWeight = FontWeight.SemiBold),
                )
                // The play button stays between the buttons before and after it.
                val center = buttons.indexOfFirst { it.id == "playPause" }.coerceAtLeast(0)
                Row(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(start = 8.dp, end = 8.dp, bottom = 16.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                    Row(Modifier.weight(1f), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                        if ("volume" in shownParts) MiniButton("volume-high", 28.dp, 15.6.dp, Otx.shapes.full)
                        Spacer(Modifier.weight(1f))
                        for (button in buttons.take(center)) MiniButton(button.icon, 32.dp, 15.6.dp, CircleShape)
                    }
                    buttons.getOrNull(center)?.let { MiniButton("pause", 42.dp, 21.6.dp, Otx.shapes.large) }
                    Row(Modifier.weight(1f), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                        for (button in buttons.drop(center + 1)) MiniButton(button.icon, 32.dp, 15.6.dp, CircleShape)
                    }
                }
                Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(3.dp).background(VIDEO_TEXT.copy(alpha = 0.3f))) { Box(Modifier.fillMaxWidth(0.35f).height(3.dp).background(Otx.colors.primary)) }
            }
        }
    }
}

@Composable
private fun MiniButton(icon: String?, size: Dp, iconSize: Dp, shape: Shape) =
    Box(Modifier.size(size).background(Color.Black.copy(alpha = 0.55f), shape), Alignment.Center) { if (icon != null) FtIcon(icon, null, Modifier.size(iconSize), VIDEO_TEXT) }

/** The bar above the navigation of a phone, whose buttons get a row of their own where they do not fit beside the title. */
@Composable
private fun PreviewMiniBar(buttons: List<OrderedItem>, title: String?) {
    val inOneRow = title == null || buttons.size <= 2
    val colors = Otx.colors
    val video = @Composable { width: Dp -> Box(Modifier.width(width).aspectRatio(16f / 9f).clip(Otx.shapes.corner(4.dp)).exampleVideo()) }
    val text = @Composable { modifier: Modifier ->
        if (title != null) Column(modifier, Arrangement.spacedBy(6.dp)) {
            Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.label.copy(fontWeight = FontWeight.SemiBold))
            Box(Modifier.fillMaxWidth(0.6f).height(10.dp).background(colors.cardInset, Otx.shapes.corner(5.dp)))
        }
    }
    val controls = @Composable {
        for (button in buttons) {
            val isPlay = button.id == "playPause"
            Box(Modifier.layoutId(button.id).size(48.dp).background(if (isPlay) colors.text.copy(alpha = 0.08f) else Color.Transparent, Otx.shapes.corner(24.dp)), Alignment.Center) {
                (if (isPlay) "pause" else button.icon)?.let { FtIcon(it, null, Modifier.size(28.8.dp)) }
            }
        }
    }
    Box(Modifier.fillMaxWidth().height(if (inOneRow) 64.dp else 108.dp).background(colors.card)) {
        if (title == null) {
            Box(Modifier.align(Alignment.CenterStart).padding(start = 8.dp)) { video(64.dp) }
            // Ends where the real bar has its hide button.
            CenteredBarButtons(Modifier.align(Alignment.Center), start = 72.dp, end = 52.dp, content = controls)
        } else if (inOneRow) Row(Modifier.fillMaxSize().padding(start = 8.dp, end = 4.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            video(64.dp)
            text(Modifier.weight(1f))
            Row { controls() }
        } else Column(Modifier.fillMaxSize().padding(bottom = 4.dp)) {
            Row(Modifier.fillMaxWidth().weight(1f).padding(start = 10.dp, end = 8.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                video(80.dp)
                text(Modifier.weight(1f))
            }
            CenteredBarButtons(Modifier, gap = 8.dp, content = controls)
        }
        Box(Modifier.fillMaxWidth().height(2.dp).background(colors.text.copy(alpha = 0.2f))) { Box(Modifier.fillMaxWidth(0.35f).height(2.dp).background(colors.primary)) }
    }
}

@Composable
private fun VideoButton(icon: String?, size: Dp, iconSize: Dp) = Box(Modifier.size(size), Alignment.Center) { if (icon != null) FtIcon(icon, null, Modifier.size(iconSize), VIDEO_TEXT) }

/** The media controls of Android 13 and later, which are the same in the notifications and on the lock screen. */
@Composable
internal fun NotificationPreview(buttons: List<OrderedItem>, isPlaylist: Boolean, modifier: Modifier) = BoxWithConstraints(modifier.clearAndSetSemantics { }, Alignment.Center) {
    val offered = if (isPlaylist) buttons else buttons.filter { it.id != MediaAction.PREVIOUS.id && it.id != MediaAction.NEXT.id }
    val layout = MediaButtons.layout(offered, OrderedItem::id)
    val isLow = maxHeight < 128.dp
    val place = if (isLow) 28.dp else 32.dp
    val icon = if (isLow) 21.6.dp else 24.dp
    Column(
        Modifier.widthIn(max = 360.dp).fillMaxWidth().clip(Otx.shapes.extraLarge).exampleVideo().background(Color.Black.copy(alpha = 0.45f)).padding(if (isLow) 12.dp else 16.dp, if (isLow) 8.dp else 12.dp),
        Arrangement.spacedBy(if (isLow) 4.dp else 12.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f), Arrangement.spacedBy(6.dp)) {
                Text(t("Settings.Interface Customizer.Example Video Title"), color = VIDEO_TEXT, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.plain.copy(fontWeight = FontWeight.SemiBold))
                if (!isLow) Box(Modifier.fillMaxWidth(0.4f).height(8.dp).background(VIDEO_TEXT.copy(alpha = 0.55f), Otx.shapes.corner(4.dp)))
            }
            Box(Modifier.size(if (isLow) 32.dp else 40.dp).background(Otx.colors.primary, Otx.shapes.large), Alignment.Center) { FtIcon("pause", null, Modifier.size(icon), Otx.colors.onPrimary) }
        }
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
            // Android keeps the places on both sides of the progress bar, also when they are empty.
            VideoButton(layout.left?.icon, place, icon)
            Box(Modifier.weight(1f).padding(horizontal = 4.dp).height(4.dp).clip(Otx.shapes.corner(2.dp)).background(VIDEO_TEXT.copy(alpha = 0.35f))) { Box(Modifier.fillMaxWidth(0.35f).height(4.dp).background(VIDEO_TEXT)) }
            for (other in listOf(layout.right) + layout.extras.take(2)) VideoButton(other?.icon, place, icon)
        }
    }
}
