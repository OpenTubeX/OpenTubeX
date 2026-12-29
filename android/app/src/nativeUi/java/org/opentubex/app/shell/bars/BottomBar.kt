package org.opentubex.app.shell.bars

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.Elevation
import org.opentubex.app.design.Otx
import org.opentubex.app.design.elevation
import org.opentubex.app.items.ItemActions
import org.opentubex.app.items.LinkTarget
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.NavigationItem
import org.opentubex.app.shell.NavigationPin
import org.opentubex.app.shell.NavigationState
import org.opentubex.app.shell.PinKind
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.tabs.Tab
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellMotion
import org.opentubex.app.shell.ui.ShellType
import org.opentubex.app.shell.ui.rememberShellHaptics
import org.opentubex.app.shell.ui.roundness

private const val MAX_DESTINATIONS = 5

/** How tall the bar is without the system's bar below it. */
@Composable
internal fun bottomBarHeight(): Dp {
    val labels by rememberSetting("navigationBarLabels", "all")
    return if (labels == "none") 48.dp else 60.dp
}

/** Whether the destination, or one of the pins in More, is the page of the tab. */
internal fun isShown(route: Route, target: String): Boolean {
    val wanted = Route(target)
    return route.path == wanted.path && wanted.query.all { (name, value) -> route.query[name] == value }
}

/** The pins of all groups lead to the same page. */
internal fun isShown(route: Route, pin: NavigationPin, kind: PinKind) = if (kind == PinKind.Groups) pin.selected && route.path == Route(pin.route).path else isShown(route, pin.route)

/** The main destinations at the bottom of narrow windows. What does not fit moves to the More sheet. */
@Composable
internal fun BottomBar(tab: Tab, navigation: NavigationState, modifier: Modifier = Modifier) {
    val labels by rememberSetting("navigationBarLabels", "all")
    val isFloating by rememberSetting("floatingNavigationBar", false)
    val needsMore = navigation.items.size > MAX_DESTINATIONS || navigation.hasPins
    val shown = if (needsMore) navigation.items.take(MAX_DESTINATIONS - 1) else navigation.items
    val sides = WindowInsets.navigationBars.asPaddingValues()
    val width = LocalShellLayout.current.width - sides.calculateLeftPadding(LayoutDirection.Ltr) - sides.calculateRightPadding(LayoutDirection.Ltr)
    val count = shown.size + if (needsMore) 1 else 0
    if (count == 0) return
    val itemWidth = if (isFloating) minOf(64.dp, (width - 40.dp - 4.dp * (count - 1)) / count) else (width - 8.dp - 4.dp * (count - 1)) / count
    val more = t("More")
    val activeIndex = shown.indexOfFirst { isShown(tab.route, "/${it.id}") }
    val isInMore = needsMore && activeIndex < 0 && (navigation.items.drop(shown.size).any { isShown(tab.route, "/${it.id}") } ||
        PinKind.entries.any { kind -> navigation.pins(kind).any { isShown(tab.route, it, kind) } })
    val texts = rememberBarLabels(
        shown.map { t(it.labelKey) } + if (needsMore) listOf(more) else emptyList(),
        shown.map { t("Mobile Navigation.${it.id}") } + if (needsMore) listOf(t("Mobile Navigation.more")) else emptyList(),
        if (isInMore) shown.size else activeIndex,
        itemWidth,
    )
    val height = bottomBarHeight()
    val shape = RoundedCornerShape(height / 2 * roundness())
    val actions = rememberItemActions()
    val items: @Composable () -> Unit = {
        shown.forEachIndexed { index, item ->
            BarItem(
                icon = item.icon,
                label = texts.texts[index],
                description = t(item.labelKey),
                size = texts.size,
                active = index == activeIndex,
                labels = labels,
                width = itemWidth,
                onClick = { TabStore.open("/${item.id}") },
                onLongClick = holdOf(item, actions),
                longClickLabel = holdLabelOf(item),
            )
        }
        if (needsMore) BarItem("ellipsis", texts.texts.last(), more, texts.size, isInMore, labels, itemWidth, onClick = { openMoreSheet(tab.id, shown.size) })
    }
    if (isFloating) {
        Box(modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.navigationBars).padding(bottom = 12.dp), contentAlignment = Alignment.Center) {
            Row(
                Modifier.elevation(Elevation.FloatingBar, shape).clip(shape).background(Otx.colors.navigation).height(height).padding(horizontal = 8.dp).selectableGroup(),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) { items() }
        }
    } else {
        Box(modifier.fillMaxWidth().background(Otx.colors.navigation).windowInsetsPadding(WindowInsets.navigationBars)) {
            Row(
                Modifier.fillMaxWidth().height(height).padding(horizontal = 4.dp).selectableGroup(),
                horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically,
            ) { items() }
        }
    }
}

/** Holding a destination opens its menu, except that of the subscriptions, which refreshes them. */
@Composable
internal fun holdOf(item: NavigationItem, actions: ItemActions): () -> Unit {
    if (item.id == "subscriptions") return ::refreshSubscriptions
    val label = t(item.labelKey)
    return { actions.openLinkMenu(LinkTarget("/${item.id}", label)) }
}

@Composable
internal fun holdLabelOf(item: NavigationItem): String =
    if (item.id == "subscriptions") t("Feed.Refresh Feed", "subscriptionName" to t(item.labelKey)) else t("Video.More Options")

@Composable
private fun BarItem(
    icon: String,
    label: String,
    description: String,
    size: TextUnit,
    active: Boolean,
    labels: String,
    width: Dp,
    onClick: () -> Unit,
    onLongClick: (() -> Unit)? = null,
    longClickLabel: String? = null,
) {
    val interaction = remember { MutableInteractionSource() }
    val haptics = rememberShellHaptics()
    val showsLabel = labels == "all" || (labels == "active" && active)
    Column(
        Modifier
            .width(width)
            .fillMaxHeight()
            .combinedClickable(
                interaction,
                indication = null,
                role = Role.Tab,
                hapticFeedbackEnabled = false,
                onLongClickLabel = longClickLabel,
                onLongClick = onLongClick?.let { action -> { haptics(); action() } },
                onClick = onClick,
            )
            .semantics(mergeDescendants = true) {
                selected = active
                contentDescription = description
            },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically),
    ) {
        IndicatorIcon(icon, active, interaction)
        if (showsLabel) {
            Text(
                label,
                color = Otx.colors.text,
                style = ShellType.style(12, 16, if (active) FontWeight.Bold else FontWeight.Medium).copy(fontSize = size),
                maxLines = 1,
                softWrap = false,
                modifier = Modifier.semantics { }.wrapContentWidth(unbounded = true),
            )
        }
    }
}

/** A destination's icon in the pill that marks the current one. */
@Composable
internal fun IndicatorIcon(icon: String, active: Boolean, interaction: MutableInteractionSource, width: Dp = 64.dp, height: Dp = 32.dp) {
    val tint by animateColorAsState(if (active) Otx.colors.primary else Otx.colors.text, ShellMotion.fastEffects(), label = "tint")
    Box(Modifier.size(width, height).navigationIndicator(active, interaction, height / 2), contentAlignment = Alignment.Center) { ShellIcon(icon, size = 28.8.dp, tint = tint) }
}

/** The pill behind the current destination and behind a held one, which narrows it and tightens its corners. */
@Composable
internal fun Modifier.navigationIndicator(active: Boolean, interaction: InteractionSource, radius: Dp): Modifier {
    val pressed by interaction.collectIsPressedAsState()
    val focused by interaction.collectIsFocusedAsState()
    val isShown = active || pressed || focused
    val scale by animateFloatAsState(if (pressed) 0.88f else if (isShown) 1f else 0.6f, ShellMotion.fastSpatial(), label = "indicator")
    val opacity by animateFloatAsState(if (isShown) 1f else 0f, ShellMotion.fastEffects(), label = "opacity")
    val fill by animateColorAsState(if (active) Otx.colors.primary.copy(alpha = 0.2f) else Otx.colors.pressed, ShellMotion.defaultEffects(), label = "fill")
    val corner by animateDpAsState((if (pressed) 12.dp else radius) * roundness(), ShellMotion.fastSpatial(), label = "corner")
    return drawBehind {
        if (opacity <= 0f) return@drawBehind
        val pill = Size(size.width * scale, size.height)
        drawRoundRect(fill, Offset((size.width - pill.width) / 2, 0f), pill, CornerRadius(corner.coerceAtLeast(0.dp).toPx()), alpha = opacity.coerceAtMost(1f))
    }
}
