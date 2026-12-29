package org.opentubex.app.items

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.constrainWidth
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.ControlFillScope
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.Tone
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.pressSurface
import org.opentubex.app.items.sheets.ProfileChipPicture
import org.opentubex.app.items.sheets.showFollowOptions
import org.opentubex.app.items.sheets.showSubscriptionOptions
import org.opentubex.app.model.Bell
import org.opentubex.app.model.FollowButton
import org.opentubex.app.model.PlatformChannelId
import org.opentubex.app.model.ProfileChip
import org.opentubex.app.model.SubscribeButton
import org.opentubex.app.model.SubscribeInput
import org.opentubex.app.shell.rememberSlice

@Serializable
internal data class ChannelId(val id: String)

@Serializable
internal data class SetBell(val id: String, val name: String, val enabled: Boolean)

@Serializable
private data class SetFollowBell(val platform: String, val id: String, val enabled: Boolean)

@Serializable
private data class FeedUrl(val url: String)

@Serializable
private data class FeedUrls(val urls: List<String>)

/**
 * Subscribes the active profile to a channel, or takes that back. Subscribed
 * channels also have a bell for their notifications, and a menu of settings.
 *
 * Where its label does not fit, it shows only icons.
 *
 * @param initial what it shows until the core answers, which else leaves its room free
 * @param opensOptions shows the settings after subscribing when there are other profiles
 * @param isAlone leaves out the bell and the settings
 * @param minWidth how wide the button is at least while it has no bell or settings
 * @param count how many subscribers the channel has, which follows the label
 */
@Composable
fun SubscribeButton(
    id: String,
    name: String,
    modifier: Modifier = Modifier,
    thumbnail: String? = null,
    handle: String? = null,
    opensOptions: Boolean = true,
    isAlone: Boolean = false,
    initial: SubscribeButton? = null,
    minWidth: Dp = 150.dp,
    count: String = "",
) {
    // Its room stays free until then, as it must not claim that the channel is not subscribed to.
    val shown = rememberSlice("subscription.button", ChannelId(id), initial) ?: return Spacer(modifier.size(minWidth.coerceAtLeast(110.dp), 48.dp))
    ActionGroup(
        label = if (count.isEmpty()) shown.label else "${shown.label} $count",
        isOn = shown.subscribed,
        onClick = { Effects.call("subscription.toggle", SubscribeInput(id, name, thumbnail, handle, openOptions = opensOptions && !isAlone)) },
        modifier = modifier,
        bell = shown.bell.takeUnless { isAlone },
        onBell = { act("subscription.setBell", SetBell(id, name, it)) },
        optionsLabel = shown.optionsLabel.takeIf { shown.hasOptions && !isAlone },
        onOptions = { showSubscriptionOptions(listOf(id), name, thumbnail, handle) },
        others = shown.others,
        minWidth = minWidth,
    )
}

/** Follows a channel of another site. */
@Composable
fun FollowButton(platform: String, id: String, modifier: Modifier = Modifier) {
    val channel = PlatformChannelId(platform, id)
    val shown = rememberSlice<PlatformChannelId, FollowButton?>("follow.button", channel, null) ?: return Spacer(modifier.size(110.dp, 48.dp))
    ActionGroup(
        label = shown.label,
        isOn = shown.followed,
        onClick = { act("follow.toggle", channel) },
        modifier = modifier,
        isEnabled = !shown.busy,
        bell = shown.bell,
        onBell = { act("follow.setBell", SetFollowBell(platform, id, it)) },
        optionsLabel = shown.optionsLabel.takeIf { shown.followed },
        onOptions = { shown.key?.let { showFollowOptions(platform, id, it) } },
        minWidth = 0.dp,
    )
}

/** Follows the feed of a podcast. */
@Composable
fun PodcastButton(feedUrl: String, isFollowed: Boolean, modifier: Modifier = Modifier) = FtButton(
    if (isFollowed) t("Subscriptions.Platforms.Following") else t("Subscriptions.Platforms.Follow"),
    { if (isFollowed) act("rss.remove", FeedUrls(listOf(feedUrl))) else act("rss.follow", FeedUrl(feedUrl)) },
    modifier,
    icon = if (isFollowed) "check" else "user-plus",
    variant = if (isFollowed) ButtonVariant.Tonal else ButtonVariant.Filled,
    tone = Tone.Primary,
)

/** One connected button whose parts share their outer corners. Pressing any of them tightens those. */
@Composable
private fun ActionGroup(
    label: String,
    isOn: Boolean,
    onClick: () -> Unit,
    modifier: Modifier,
    isEnabled: Boolean = true,
    bell: Bell?,
    onBell: (Boolean) -> Unit,
    optionsLabel: String?,
    onOptions: () -> Unit,
    others: List<ProfileChip> = emptyList(),
    minWidth: Dp = 150.dp,
) {
    val main = remember { MutableInteractionSource() }
    val bells = remember { MutableInteractionSource() }
    val options = remember { MutableInteractionSource() }
    val isPressed = listOf(main, bells, options).map { it.collectIsPressedAsState().value }.any { it }
    val roundness = Otx.shapes.roundness
    val corner by animateDpAsState((if (isPressed) 12.dp else 24.dp) * roundness, Otx.motion.fastSpatial(), label = "corner")
    val tint = Otx.colors.token("button-tonal-primary", Otx.colors.cardInset)
    val text = Otx.colors.text
    ControlFillScope {
        val container by animateColorAsState(if (isOn) tint else Otx.colors.primary, Otx.motion.defaultEffects(), label = "container")
        val content by animateColorAsState(if (isOn) text else Otx.colors.onPrimary, Otx.motion.defaultEffects(), label = "content")
        val divider = Otx.colors.divider
        val pop = rememberPop(isOn)
        val shape = RoundedCornerShape(corner.coerceAtLeast(0.dp))
        CompositionLocalProvider(LocalContentColor provides content) {
            Fitting(modifier) { isCompact -> Row(
                Modifier
                    .height(48.dp)
                    .graphicsLayer {
                        val scale = 0.9f + 0.1f * pop.value
                        scaleX = scale
                        scaleY = scale
                        clip = true
                        this.shape = shape
                        alpha = if (isEnabled) 1f else 0.6f
                    }
                    .background(container),
            ) {
                val hasMore = bell != null || optionsLabel != null
                Segment(main, content, label, onClick, isEnabled, Modifier.widthIn(min = if (isCompact) 48.dp else if (hasMore) minWidth.coerceAtMost(100.dp) else minWidth), padding = if (isCompact) 12.dp else if (hasMore) 6.5.dp else 16.dp) {
                    FtIcon(if (isOn) "check" else "user-plus", null, Modifier.size(17.5.dp, 16.8.dp).graphicsLayer { scaleX = pop.value; scaleY = pop.value })
                    if (!isCompact) Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.label)
                }
                if (bell != null) {
                    Divider(divider)
                    Segment(bells, content, bell.label, { onBell(!bell.on) }, true, Modifier.widthIn(min = 35.6.dp), padding = 6.4.dp, isOn = bell.on) {
                        FtIcon(if (bell.on) "bell" else "bell-slash", null, Modifier.size(21.6.dp))
                    }
                }
                if (optionsLabel != null) {
                    Divider(divider)
                    Segment(options, content, optionsLabel, onOptions, true, Modifier.widthIn(min = 21.3.dp), padding = if (others.isEmpty()) 2.dp else 6.dp) {
                        if (others.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy((-12).dp)) {
                            for (profile in others) Box(Modifier.background(container, CircleShape).padding(2.dp)) { ProfileChipPicture(profile, 18.dp) }
                        }
                        Chevron()
                    }
                }
            } }
        }
    }
}

/** Lays out [content], and its compact form where that is wider than the space. */
@Composable
private fun Fitting(modifier: Modifier, content: @Composable (isCompact: Boolean) -> Unit) = SubcomposeLayout(modifier) { constraints ->
    val free = Constraints(maxHeight = constraints.maxHeight)
    val full = subcompose(false) { content(false) }.single().measure(free)
    val placeable = if (full.width <= constraints.maxWidth) full else subcompose(true) { content(true) }.single().measure(free)
    layout(constraints.constrainWidth(placeable.width), placeable.height) { placeable.place(0, 0) }
}

/** From 0 to 1 when [isOn] changes, and 1 from the start. */
@Composable
private fun rememberPop(isOn: Boolean): Animatable<Float, *> {
    val pop = remember { Animatable(1f) }
    var last by remember { mutableStateOf(isOn) }
    LaunchedEffect(isOn) {
        if (last == isOn) return@LaunchedEffect
        last = isOn
        pop.snapTo(0f)
        pop.animateTo(1f, Otx.motion.fastSpatial())
    }
    return pop
}

/** An arrow down, as the corner of a square. */
@Composable
private fun Chevron() {
    val color = LocalContentColor.current
    Canvas(Modifier.size(9.dp)) {
        val line = 2.dp.toPx()
        val end = size.width - line / 2
        translate(top = -2.dp.toPx()) {
            rotate(45f) { drawPath(Path().apply { moveTo(end, 0f); lineTo(end, end); lineTo(0f, end) }, color, style = Stroke(line)) }
        }
    }
}

@Composable
private fun Divider(color: Color) = Spacer(Modifier.width(lineWidth(1.dp)).fillMaxHeight().background(color))

@Composable
private fun Segment(
    interactions: MutableInteractionSource,
    content: Color,
    label: String,
    onClick: () -> Unit,
    isEnabled: Boolean,
    modifier: Modifier,
    padding: Dp,
    isOn: Boolean? = null,
    children: @Composable RowScope.() -> Unit,
) {
    val style = PressStyle(Color.Transparent, content.copy(alpha = 0.08f), content.copy(alpha = 0.12f), focus = content)
    Row(
        modifier
            .fillMaxHeight()
            .pressSurface(interactions, style)
            .clickable(interactions, indication = null, enabled = isEnabled, role = Role.Button, onClick = onClick)
            .semantics {
                contentDescription = label
                if (isOn != null) toggleableState = ToggleableState(isOn)
            }
            .padding(horizontal = padding),
        Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
        Alignment.CenterVertically,
        children,
    )
}
