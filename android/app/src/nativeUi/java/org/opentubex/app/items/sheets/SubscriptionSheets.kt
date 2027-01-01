package org.opentubex.app.items.sheets

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonColor
import org.opentubex.app.design.ButtonSize
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.ControlFillScope
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtSwitch
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.scrollsWithBar
import org.opentubex.app.design.tabular
import org.opentubex.app.design.userText
import org.opentubex.app.items.EffectSheets
import org.opentubex.app.items.Effects
import org.opentubex.app.items.ItemIcon
import org.opentubex.app.items.act
import org.opentubex.app.items.showSheet
import org.opentubex.app.model.ChannelIds
import org.opentubex.app.model.ChannelPlatform
import org.opentubex.app.model.DailyLimit
import org.opentubex.app.model.FollowNotification
import org.opentubex.app.model.GroupState
import org.opentubex.app.model.ProfileChip
import org.opentubex.app.model.SubscribeInput
import org.opentubex.app.model.SubscriptionOptions
import org.opentubex.app.model.SubscriptionPreferences
import org.opentubex.app.shell.overlays.PromptPlace
import org.opentubex.app.shell.overlays.promptInset
import org.opentubex.app.shell.rememberSlice
import org.opentubex.app.shell.ui.parseColor

@Serializable
private data class ToggleFeedType(val ids: List<String>, val type: String, val notifications: Boolean = false)

@Serializable
private data class SetLimit(val ids: List<String>, val limit: JsonPrimitive)

@Serializable
private data class SetMembersOnly(val ids: List<String>, val shown: Boolean)

@Serializable
private data class SetMembers(val kind: String, val id: String, val memberIds: List<String>, val included: Boolean)

@Serializable
private data class ToggleNotification(val ids: List<String>, val type: String)

/**
 * The settings of a subscription: what shows in the feeds, what notifies, the
 * daily limit, the profiles that have the channel, and its groups. Several
 * [ids] change together.
 */
fun showSubscriptionOptions(ids: List<String>, name: String = "", thumbnail: String? = null, handle: String? = null, onClosed: () -> Unit = {}) {
    showSheet(t("Channel.Subscription settings"), onClosed, bottom = 11.dp) { close ->
        val options = rememberSlice<ChannelIds, SubscriptionOptions?>("subscription.options", ChannelIds(ids), null) ?: return@showSheet
        Column(Modifier.weight(1f, fill = false).scrollsWithBar()) {
            options.description?.let { Text(it, Modifier.padding(horizontal = 18.dp), Otx.colors.textSecondary, style = Otx.type.supporting) }
            options.preferences?.let { Preferences(ids, it, Modifier.padding(horizontal = 12.dp)) }
            if (options.preferences != null && (options.profiles.isNotEmpty() || options.groups != null)) HorizontalDivider(thickness = lineWidth(), color = Otx.colors.divider)
            Column(Modifier.padding(horizontal = 12.dp)) {
                if (options.profiles.isNotEmpty()) Section("circle-user", t("Settings.Sync Settings.Profiles")) {
                    for (profile in options.profiles) ChipButton(
                        profile.name, if (profile.subscribed) "on" else "off",
                        { Effects.call("subscription.toggle", SubscribeInput(ids[0], name, thumbnail, handle, profile.id, inOptions = true)) },
                        leading = { ProfileChipPicture(profile, 18.dp) },
                    )
                }
                options.groups?.let { groups -> Section("layer-group", t("Subscription Groups.Groups")) { GroupChips(groups, ids, close) } }
            }
        }
    }
}

/** The same for what several channels share, without what each has on its own. */
internal fun showSubscriptionSettings(ids: List<String>, description: String) {
    showSheet(t("Channel.Subscription settings"), prompt = PromptPlace(480.dp, shrinksTitle = false)) { close ->
        val options = rememberSlice<ChannelIds, SubscriptionOptions?>("subscription.options", ChannelIds(ids), null) ?: return@showSheet
        Column(Modifier.weight(1f, fill = false).scrollsWithBar().fillMaxWidth().padding(horizontal = promptInset)) {
            PromptNote(description)
            val hasBoth = options.preferences != null && options.follow != null
            options.preferences?.let {
                if (hasBoth) PlatformHeading(listOf(YouTube))
                Preferences(ids, it)
            }
            options.follow?.let {
                if (hasBoth) PlatformHeading(it.platforms)
                FollowForm(ids, it.notifications, it.dailyLimit, it.hidesRefreshErrors)
            }
        }
        CloseButton(close)
    }
}

/** Puts channels and feeds into groups, or takes them out. [ids] are their keys in those, which are the same as the IDs of channels on YouTube. */
internal fun showGroupsPrompt(ids: List<String>, description: String, onClosed: () -> Unit = {}) = showSheet(t("Subscription Groups.Add to Group"), onClosed, PromptPlace(480.dp, shrinksTitle = false)) { close ->
    val groups = rememberSlice("subscription.groups", ChannelIds(ids), emptyList<GroupState>())
    Column(Modifier.weight(1f, fill = false).scrollsWithBar().padding(horizontal = promptInset)) {
        PromptNote(description)
        FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(6.dp)) { GroupChips(groups, ids, close) }
    }
    CloseButton(close)
}

@Composable
private fun PromptNote(text: String) = Text(text, Modifier.fillMaxWidth().padding(bottom = 16.dp), Otx.colors.textSecondary, textAlign = TextAlign.Center, style = Otx.type.plain.userText())

@Composable
private fun CloseButton(close: () -> Unit) = FtButton(t("Close"), close, Modifier.padding(top = 21.dp, bottom = 5.dp), "xmark")

@Composable
private fun Preferences(ids: List<String>, preferences: SubscriptionPreferences, modifier: Modifier = Modifier) = PreferencesForm(
    preferences, { type, notifications -> act("subscription.toggleFeedType", ToggleFeedType(ids, type, notifications)) },
    { act("subscription.setDailyLimit", SetLimit(ids, it)) }, { act("subscription.setMembersOnly", SetMembersOnly(ids, it)) }, modifier,
)

/**
 * What shows of one or several channels, and what notifies.
 *
 * @param onToggle gets the feed type, and whether it is about its notifications
 * @param onShowErrors shows the errors of the channel again. Null where they show.
 * @param isCentered whether the labels and choices are in the middle
 */
@Composable
internal fun PreferencesForm(
    preferences: SubscriptionPreferences, onToggle: (type: String, notifications: Boolean) -> Unit, onLimit: (JsonPrimitive) -> Unit, onMembersOnly: (Boolean) -> Unit,
    modifier: Modifier = Modifier, onShowErrors: (() -> Unit)? = null, isCentered: Boolean = false,
) = Column(modifier.fillMaxWidth()) {
    Section("subscriptions", t("Channel.Show in subscription feed"), isCentered = isCentered) {
        for (type in preferences.feedTypes) ChipButton(type.label, type.shown, { onToggle(type.id, false) }, icon = type.icon)
    }
    if (preferences.feedTypes.any { it.notifies != null }) Section("bell", t("Channel.Notify about new uploads"), if (preferences.notificationsOff) 0.7f else 1f, isCentered) {
        for (type in preferences.feedTypes) type.notifies?.let { state ->
            ChipButton(type.label, state, { onToggle(type.id, true) }, icon = type.icon, isEnabled = type.shown != "off")
        }
    }
    DailyLimitSection(preferences.dailyLimit, isCentered, onLimit)
    preferences.membersOnly?.let { state ->
        HorizontalDivider(Modifier.padding(top = 4.dp, bottom = 4.dp), thickness = lineWidth(), color = Otx.colors.divider)
        FtSwitch(t("Channel.Show members-only videos"), state == "on", onMembersOnly, Modifier.fillMaxWidth(), icon = "users", trailing = true)
    }
    if (onShowErrors != null) ShowErrorsButton(onShowErrors)
}

/** Only shows for channels whose errors the user hid from the feed. */
@Composable
private fun ColumnScope.ShowErrorsButton(onClick: () -> Unit) =
    FtButton(t("Channel.Show refresh errors"), onClick, Modifier.align(Alignment.End), "eye", ButtonVariant.Text, size = ButtonSize.ExtraSmall, color = ButtonColor(Color.Transparent, Otx.colors.textSecondary))

@Composable
private fun SectionLabel(icon: String, label: String, isCentered: Boolean = false) = Row(
    Modifier.fillMaxWidth().padding(top = 7.dp, bottom = 5.dp).semantics { heading() },
    Arrangement.spacedBy(6.dp, if (isCentered) Alignment.CenterHorizontally else Alignment.Start),
    Alignment.CenterVertically,
) {
    val style = Otx.type.caption.copy(lineHeight = 14.4.sp, fontWeight = FontWeight.SemiBold)
    FtIcon(icon, null, Modifier.size(iconSizeFor(style.fontSize)), Otx.colors.textSecondary)
    Text(label.uppercase(), color = Otx.colors.textSecondary, style = style)
}

@Composable
internal fun Section(icon: String, label: String, opacity: Float = 1f, isCentered: Boolean = false, chips: @Composable () -> Unit) = Column(Modifier.padding(start = 6.dp, top = 2.dp, end = 6.dp, bottom = 8.dp)) {
    SectionLabel(icon, label, isCentered)
    FlowRow(Modifier.fillMaxWidth().alpha(opacity), Arrangement.spacedBy(6.dp, if (isCentered) Alignment.CenterHorizontally else Alignment.Start), Arrangement.spacedBy(6.dp)) { chips() }
}

/** A choice that is on, off, or `mixed` when only some of the channels have it. */
@Composable
internal fun ChipButton(
    label: String,
    state: String,
    onClick: () -> Unit,
    icon: String? = null,
    isEnabled: Boolean = true,
    isDashed: Boolean = false,
    leading: (@Composable () -> Unit)? = null,
) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val style = remember(colors, roundness, state, isDashed) {
        val rest = when (state) {
            "on" -> colors.primary.copy(alpha = 0.2f)
            "mixed" -> colors.primary.copy(alpha = 0.08f)
            else -> Color.Transparent
        }
        PressStyle(
            rest, PressStyle.stateLayer(rest, colors.text, 0.08f), PressStyle.stateLayer(rest, colors.text, 0.12f),
            radius = 20.dp * roundness, pressedRadius = 12.dp * roundness,
            border = if (state == "on" || isDashed) Color.Transparent else if (state == "mixed") colors.primary.copy(alpha = 0.55f).compositeOver(colors.border) else colors.border,
            focus = colors.primary, focusContrast = colors.focusContrast,
        )
    }
    val dash = colors.border
    Row(
        Modifier
            .heightIn(min = 40.dp)
            .alpha(if (isEnabled) 1f else 0.4f)
            .pressSurface(interactions, style, state)
            .drawBehind {
                if (isDashed) drawRoundRect(dash, cornerRadius = CornerRadius(size.minDimension / 2 * roundness.coerceAtMost(1f)), style = Stroke(1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx()))))
            }
            .clickable(interactions, indication = null, enabled = isEnabled, role = if (isDashed) Role.Button else Role.Checkbox, onClick = onClick)
            .semantics {
                if (!isDashed) toggleableState = when (state) {
                    "on" -> ToggleableState.On
                    "mixed" -> ToggleableState.Indeterminate
                    else -> ToggleableState.Off
                }
            }
            .padding(start = 11.dp, end = 13.dp),
        Arrangement.spacedBy(6.dp),
        Alignment.CenterVertically,
    ) {
        val size = Modifier.size(20.dp, 19.2.dp)
        when {
            state == "on" -> FtIcon("check", null, size, colors.primary)
            state == "mixed" -> FtIcon("minus", null, size, colors.primary)
            leading != null -> leading()
            icon != null -> ItemIcon(icon, null, size, if (isDashed) colors.textSecondary else colors.text)
        }
        Text(label, color = if (isDashed) colors.textSecondary else colors.text, style = Otx.type.plain)
    }
}

/** The groups that the channels can be in, and a new one for them. */
@Composable
internal fun GroupChips(groups: List<GroupState>, ids: List<String>, close: () -> Unit) {
    for (group in groups) ChipButton(group.name, group.state, { act("groups.setMembers", SetMembers("subscription", group.id, ids, included = group.state != "on")) }, icon = group.icon)
    ChipButton(
        t("Subscription Groups.New Group"), "off",
        {
            close()
            EffectSheets.show("groupEditor", buildJsonObject {
                put("kind", "subscription")
                putJsonArray("memberIds") { for (id in ids) add(id) }
            })
        },
        icon = "plus", isDashed = true,
    )
}

@Composable
private fun DailyLimitSection(limit: DailyLimit, isCentered: Boolean, onChange: (JsonPrimitive) -> Unit) = Column(Modifier.padding(start = 6.dp, top = 2.dp, end = 6.dp, bottom = 8.dp)) {
    SectionLabel("calendar-day", t("Channel.Videos per day"), isCentered)
    DailyLimitControl(limit, onChange)
}

/** The global limit, none, or a number of its own. */
@Composable
private fun DailyLimitControl(limit: DailyLimit, onChange: (JsonPrimitive) -> Unit) {
    var draft by remember(limit.count) { mutableIntStateOf(limit.count ?: 1) }
    val line = Otx.colors.border
    val on = Otx.colors.primary.copy(alpha = 0.2f)
    val isCount = limit.choice == "count"
    val corner = 12.dp * Otx.shapes.roundness
    fun step(by: Int) {
        val next = (draft + by).coerceIn(1, limit.max)
        draft = next
        onChange(JsonPrimitive(next))
    }
    Column(Modifier.fillMaxWidth().clip(Otx.shapes.medium).border(lineWidth(1.dp), line, Otx.shapes.medium)) {
        SharedRow {
            for ((index, choice) in listOf("global" to t("Channel.Use global setting"), "unlimited" to t("Channel.Unlimited")).withIndex()) {
                val divider = if (index == 0) Modifier else Modifier.drawBehind {
                    val width = 1.dp.toPx()
                    drawRect(line, Offset(if (layoutDirection == LayoutDirection.Rtl) size.width - width else 0f, 0f), Size(width, size.height))
                }
                LimitPart(choice.second, divider, isOn = limit.choice == choice.first, ring = if (index == 0) RoundedCornerShape(topStart = corner) else RoundedCornerShape(topEnd = corner), onClick = { onChange(JsonPrimitive(choice.first)) }) {
                    LimitText(choice.second, limit.choice == choice.first)
                }
            }
        }
        Spacer(Modifier.fillMaxWidth().height(lineWidth(1.dp)).background(line))
        Row(Modifier.height(IntrinsicSize.Min).heightIn(min = 44.dp).background(if (isCount) on else Color.Transparent)) {
            LimitPart(t("Channel.Fewer videos per day"), Modifier.width(44.dp), isEnabled = draft > 1, ring = RoundedCornerShape(bottomStart = corner), onClick = { step(-1) }) { FtIcon("minus", null, Modifier.size(19.2.dp), Otx.colors.textSecondary) }
            LimitPart(draft.toString(), Modifier.weight(1f), onClick = { onChange(JsonPrimitive(draft)) }) { LimitText(draft.toString(), isCount) }
            LimitPart(t("Channel.More videos per day"), Modifier.width(44.dp), isEnabled = draft < limit.max, ring = RoundedCornerShape(bottomEnd = corner), onClick = { step(1) }) { FtIcon("plus", null, Modifier.size(19.2.dp), Otx.colors.textSecondary) }
        }
    }
}

/** Parts as wide as their content that share what is left. */
@Composable
private fun SharedRow(content: @Composable () -> Unit) = Layout(content, Modifier.fillMaxWidth()) { parts, constraints ->
    val widths = parts.map { it.maxIntrinsicWidth(Constraints.Infinity) }
    val spare = (constraints.maxWidth - widths.sum()) / parts.size
    // Without room for all in one line, everyone gets as much.
    val shares = if (spare < 0) widths.map { constraints.maxWidth / parts.size } else widths.map { it + spare }
    val height = parts.zip(shares).maxOf { (part, width) -> part.minIntrinsicHeight(width) }.coerceAtLeast(40.dp.roundToPx())
    val placed = parts.zip(shares) { part, width -> part.measure(Constraints.fixed(width, height)) }
    layout(constraints.maxWidth, height) {
        var x = 0
        for (part in placed) {
            part.placeRelative(x, 0)
            x += part.width
        }
    }
}

@Composable
private fun LimitText(text: String, isOn: Boolean) = Text(
    text, color = if (isOn) Otx.colors.text else Otx.colors.textSecondary, textAlign = TextAlign.Center,
    style = Otx.type.plain.copy(fontWeight = if (isOn) FontWeight.SemiBold else FontWeight.Normal).tabular(),
)

@Composable
private fun LimitPart(label: String, modifier: Modifier, isOn: Boolean = false, isEnabled: Boolean = true, ring: Shape? = null, onClick: () -> Unit, content: @Composable () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val rest = if (isOn) colors.primary.copy(alpha = 0.2f) else Color.Transparent
    Box(
        modifier
            .fillMaxHeight()
            .pressSurface(interactions, PressStyle(rest, colors.pressed, colors.pressed, focus = colors.primary, ring = ring), state = isOn)
            .alpha(if (isEnabled) 1f else 0.4f)
            .clickable(interactions, indication = null, enabled = isEnabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label }
            .padding(horizontal = 8.dp),
        Alignment.Center,
    ) { content() }
}

/** What followed channels of other sites notify about, and how much of them shows per day. [ids] are their keys in the groups. */
@Composable
internal fun FollowForm(ids: List<String>, notifications: List<FollowNotification>, limit: DailyLimit, hidesErrors: Boolean, isCentered: Boolean = false) {
    if (notifications.isNotEmpty()) Section("bell", t("Channel.Notify about new uploads"), isCentered = isCentered) {
        for (type in notifications) ChipButton(type.label, type.state, { act("follow.toggleNotification", ToggleNotification(ids, type.id)) }, icon = type.icon)
    }
    DailyLimitSection(limit, isCentered) { act("follow.setDailyLimit", SetLimit(ids, it)) }
    if (hidesErrors) Column(Modifier.fillMaxWidth()) { ShowErrorsButton { act("follow.showRefreshErrors", ChannelIds(ids)) } }
}

internal val YouTube = ChannelPlatform("YouTube", "fab:youtube")

/** Tells which channels the settings under it change, where those of YouTube and of other sites show together. */
@Composable
internal fun PlatformHeading(platforms: List<ChannelPlatform>, isCentered: Boolean = false) = FlowRow(
    Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 8.dp).semantics { heading() },
    Arrangement.spacedBy(12.dp, if (isCentered) Alignment.CenterHorizontally else Alignment.Start),
) {
    for (platform in platforms) Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
        platform.icon?.let { FtIcon(it, null, Modifier.size(16.8.dp)) }
        Text(platform.name, style = Otx.type.plain.copy(fontWeight = FontWeight.SemiBold))
    }
}

/** The settings of a followed channel of another site, and its groups. [key] is its key in those. */
internal fun showFollowOptions(key: String) {
    showSheet(t("Subscriptions.Platforms.Follow Settings")) { close ->
        val options = rememberSlice<ChannelIds, SubscriptionOptions?>("subscription.options", ChannelIds(listOf(key)), null) ?: return@showSheet
        val groups = rememberSlice("subscription.groups", ChannelIds(listOf(key)), emptyList<GroupState>())
        Column(Modifier.weight(1f, fill = false).scrollsWithBar().padding(horizontal = 12.dp)) {
            options.follow?.let { FollowForm(listOf(key), it.notifications, it.dailyLimit, it.hidesRefreshErrors) }
            Section("layer-group", t("Subscription Groups.Groups")) { GroupChips(groups, listOf(key), close) }
        }
    }
}

/** The round picture of a profile: an image, emoji or icon it chose, or its first letter. */
@Composable
internal fun ProfileChipPicture(profile: ProfileChip, size: Dp, modifier: Modifier = Modifier) = ControlFillScope {
    val content = profile.foreground?.let { parseColor(it, Otx.colors.onPrimary) } ?: Otx.colors.onPrimary
    Box(modifier.size(size).clip(CircleShape).background(parseColor(profile.background, Otx.colors.primary)), Alignment.Center) {
        val icon = profile.icon
        when {
            icon == null -> {
                val fontSize = with(LocalDensity.current) { (size * 0.5f).toSp() }
                Text(profile.initial, color = content, maxLines = 1, style = Otx.type.label.copy(fontSize = fontSize, lineHeight = fontSize, fontWeight = FontWeight.SemiBold))
            }
            icon.startsWith("image:") -> AsyncImage(icon.removePrefix("image:"), null, Modifier.size(size), contentScale = ContentScale.Crop)
            else -> ItemIcon(icon, null, Modifier.size(size * 0.6f), content)
        }
    }
}
