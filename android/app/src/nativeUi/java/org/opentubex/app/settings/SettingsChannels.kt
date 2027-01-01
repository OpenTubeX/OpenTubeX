package org.opentubex.app.settings

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import org.opentubex.app.core.Core
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.*
import org.opentubex.app.design.BoxWithConstraints
import org.opentubex.app.items.cards.pressLink
import org.opentubex.app.items.pageLink
import org.opentubex.app.items.sheets.FollowForm
import org.opentubex.app.items.sheets.PlatformHeading
import org.opentubex.app.items.sheets.PreferencesForm
import org.opentubex.app.items.sheets.YouTube
import org.opentubex.app.model.ChannelPlatform
import org.opentubex.app.model.DailyLimit
import org.opentubex.app.model.FeedTypeState
import org.opentubex.app.model.FollowNotification
import org.opentubex.app.model.SubscriptionPreferences
import org.opentubex.app.player.controls.formatZoom
import org.opentubex.app.shell.MenuEntry

private const val PAGE = 24
private const val PICKER_PAGE = 50
private const val SPEED_STEP = 0.05f
private const val MAX_DAILY_VIDEOS = 30

/** The preferences in a field, whose label rises above it. */
private val LABELED = setOf("videoQuality", "audioTrack")

// --- Playback settings of single channels

@Immutable
@Serializable
private class SavedChannels(val count: Int = 0, val shownCount: Int = 0, val channels: List<SavedChannel> = emptyList())

@Immutable
@Serializable
private class SavedChannel(
    val id: String,
    val name: String,
    val thumbnail: String? = null,
    val handle: String? = null,
    val platform: ChannelPlatform? = null,
    /** Its page, null where links to channels are off. */
    val route: String? = null,
    val offersAutoQuality: Boolean = false,
    val preferences: List<ChannelPreference> = emptyList(),
    val missing: List<ChannelPreference> = emptyList(),
)

@Immutable
@Serializable
private class ChannelPreference(val type: String, val label: String, val icon: String? = null, val value: JsonPrimitive? = null)

@Immutable
@Serializable
private class PreferenceOptions(val audioTracks: List<PreferenceOption> = emptyList(), val qualities: List<PreferenceOption> = emptyList())

@Immutable
@Serializable
private class PreferenceOption(val value: String, val label: String)

@Serializable
private class PreferenceInput(val channel: String, val type: String? = null, val value: JsonElement? = null)

/** The channels whose speed, quality, audio track or subtitles the user set apart from the others. */
@Composable
internal fun SavedChannelsPage() {
    val actions = LocalSettingsScope.current.actions
    var query by rememberSaveable { mutableStateOf("") }
    var limit by rememberSaveable { mutableIntStateOf(PAGE) }
    var adds by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { lookUpNames("settings.loadChannelNames", NoInput) }
    val state = rememberSlice<ListQuery, SavedChannels>("settings.savedChannels", ListQuery(rememberSettled(query).value, limit)).value ?: return
    val hasOthers = (rememberSlice<ListQuery, SavedChannels>("settings.channelsWithoutPreferences", ListQuery("", 1)).value?.count ?: 0) > 0
    val options = rememberCall<NoInput, PreferenceOptions>("settings.channelPreferenceOptions", NoInput).value ?: PreferenceOptions()
    val list = rememberLazyListState()
    LoadMoreAtEnd(list, { state.shownCount > limit }) { limit += PAGE }
    val keys = "Settings.Channel Settings"
    LazyColumn(Modifier.fillMaxSize().imePadding().ftScrollbar(list), list, pagePadding(20.dp, 20.dp), verticalArrangement = Arrangement.spacedBy(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        if (hasOthers || state.count > 5) item("tools") {
            Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.End) {
                if (state.count > 5) SearchChannels(query) { query = it; limit = PAGE }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (hasOthers) FtButton(t("$keys.Add Subscribed Channel"), { adds = true }, icon = "plus")
                    SettingsTree.loaded?.row("savedChannels")?.let { ListMarks(it, Modifier.padding(start = 8.dp)) }
                }
            }
        }
        if (state.channels.isEmpty()) {
            item("empty") { FtStatusMessage(t(if (state.count == 0) "$keys.No Saved Channels" else "$keys.No Matching Channels"), Modifier.padding(top = 18.dp), icon = if (state.count == 0) "users" else "magnifying-glass", compact = true) }
        }
        items(state.channels, { it.id }, { "channel" }) { channel ->
            Column(Modifier.widthIn(max = 760.dp).channelCard(), Arrangement.spacedBy(12.dp)) {
                ChannelHeader(channel)
                BoxWithConstraints {
                    val columns = ((maxWidth + 16.dp) / 266.dp).toInt().coerceIn(1, channel.preferences.size.coerceAtLeast(1))
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (row in channel.preferences.chunked(columns)) Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                            for (preference in row) {
                                Row(Modifier.weight(1f).heightIn(min = 86.dp).padding(top = if (preference.type in LABELED) 21.dp else 30.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                                    FtIcon(preference.icon.orEmpty(), null, Modifier.size(24.dp, 19.2.dp), Otx.colors.textSecondary)
                                    PreferenceControl(channel, preference, options, Modifier.weight(1f))
                                    FtIconButton("xmark", "${t("$keys.Forget Value")}: ${preference.label}", { actions.run { tell("settings.removeChannelPreference", PreferenceInput(channel.id, preference.type)) } }, variant = IconButtonVariant.Base)
                                }
                            }
                            repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                        }
                    }
                }
            }
        }
    }
    if (adds) AddChannelDialog { adds = false }
}

@Composable
private fun Modifier.channelCard(isSelected: Boolean = false) = fillMaxWidth().border(
    lineWidth(1.dp), if (isSelected) Otx.colors.primary.copy(alpha = 0.55f).compositeOver(Otx.colors.border) else Otx.colors.border, Otx.shapes.large,
).padding(17.dp)

@Composable
private fun SearchChannels(query: String, modifier: Modifier = Modifier, onChange: (String) -> Unit) = FtTextField(
    query, onChange, t("Settings.Channel Settings.Search Channels"), modifier.fillMaxWidth(), icon = "magnifying-glass", placeholder = t("Form Inputs.Search Text Hint"), clearable = true,
)

/** The name of a channel over its handle, or the site that it is on. */
@Composable
private fun ChannelName(channel: SavedChannel, modifier: Modifier = Modifier, isHeading: Boolean = false) = Column(modifier) {
    Text(channel.name, style = if (isHeading) Otx.type.plain.copy(fontWeight = FontWeight.Medium) else Otx.type.plain)
    channel.handle?.let { Text(it, color = Otx.colors.textSecondary, style = Otx.type.plainSmall) }
    channel.platform?.let { PlatformName(it) }
}

@Composable
private fun PlatformName(platform: ChannelPlatform) = Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
    platform.icon?.let { FtIcon(it, null, Modifier.size(16.8.dp), Otx.colors.textSecondary) }
    Text(platform.name, color = Otx.colors.textSecondary, style = Otx.type.plainSmall)
}

@Composable
private fun ChannelHeader(channel: SavedChannel) {
    val scope = LocalSettingsScope.current
    val keys = "Settings.Channel Settings"
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Row(
            Modifier.weight(1f).then(channel.route?.let { Modifier.pressLink(pageLink(it, channel.name, channel.thumbnail)) } ?: Modifier),
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
        ) {
            FtAvatar(channel.thumbnail, 40.dp)
            ChannelName(channel, Modifier.weight(1f), isHeading = true)
        }
        if (channel.missing.isNotEmpty()) {
            FtIconButton("plus", "${t("$keys.Add Setting")}: ${channel.name}", {
                scope.overlays.menu(t("$keys.Add Setting"), channel.missing.map { missing ->
                    MenuEntry(missing.label, missing.icon) { scope.actions.run { tell("settings.saveChannelPreference", PreferenceInput(channel.id, missing.type)) } }
                })
            }, variant = IconButtonVariant.Base)
        }
        FtIconButton("trash", "${t("$keys.Forget Channel")}: ${channel.name}", { scope.actions.run { tell("settings.removeChannelPreference", PreferenceInput(channel.id)) } }, variant = IconButtonVariant.Destructive)
    }
}

@Composable
private fun PreferenceControl(channel: SavedChannel, preference: ChannelPreference, options: PreferenceOptions, modifier: Modifier) {
    val actions = LocalSettingsScope.current.actions
    fun save(value: JsonElement) = actions.run { tell("settings.saveChannelPreference", PreferenceInput(channel.id, preference.type, value)) }
    val value = preference.value
    when (preference.type) {
        "playbackSpeed" -> {
            val max by rememberSetting("maxVideoPlaybackRate", 3f)
            FtSlider(preference.label, value?.number ?: 1f, { save(numberValue(it)) }, 0.1f..max, SPEED_STEP, modifier, format = { "${numberValue(it).content}x" })
        }
        "volumeBoost" -> FtSlider(preference.label, value?.number ?: 1f, { save(numberValue(it)) }, 1f..2f, SPEED_STEP, modifier, format = ::formatZoom)
        "subtitlesState" -> FtSwitch(preference.label, value?.isOn == true, { save(JsonPrimitive(it)) }, modifier)
        else -> {
            val offered = if (preference.type == "audioTrack") options.audioTracks else options.qualities.filter { it.value != "auto" || channel.offersAutoQuality }
            FtSelect(preference.label, offered.map { SelectOption(it.value, it.label) }, value?.text.orEmpty(), { save(JsonPrimitive(it)) }, modifier)
        }
    }
}

/** Adds settings for a channel that has none yet. */
@Composable
private fun AddChannelDialog(onClosed: () -> Unit) {
    val actions = LocalSettingsScope.current.actions
    var query by remember { mutableStateOf("") }
    var limit by remember { mutableIntStateOf(PICKER_PAGE) }
    val state = rememberSlice<ListQuery, SavedChannels>("settings.channelsWithoutPreferences", ListQuery(rememberSettled(query).value, limit)).value
    val list = rememberLazyListState()
    LoadMoreAtEnd(list, { (state?.shownCount ?: 0) > limit }) { limit += PICKER_PAGE }
    FtPromptDialog(t("Settings.Channel Settings.Add Subscribed Channel"), onClosed, 800.dp, buttons = { close -> FtButton(t("Close"), close, icon = "xmark") }) { close ->
        FtTextField(
            query, { query = it; limit = PICKER_PAGE }, t("Settings.Channel Settings.Search Channels"), Modifier.padding(start = 12.dp, end = 12.dp, bottom = 34.dp),
            icon = "magnifying-glass", placeholder = t("Form Inputs.Search Text Hint"), clearable = true, focusRequester = rememberFieldFocus(),
        )
        when {
            state == null -> Box(Modifier.fillMaxWidth().padding(24.dp), Alignment.Center) { FtLoader(LoaderSize.Inline) }
            state.channels.isEmpty() -> Text(t("Settings.Channel Settings.No Matching Channels"), Modifier.padding(24.dp), Otx.colors.textSecondary, style = Otx.type.body)
            else -> LazyColumn(Modifier.weight(1f, fill = false).ftScrollbar(list), list, PaddingValues(12.dp, 0.dp, 12.dp, 2.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                items(state.channels, { it.id }, { "channel" }) { channel ->
                    Row(
                        Modifier.fillMaxWidth().clip(Otx.shapes.extraSmall).clickable(role = Role.Button) {
                            actions.run { if (Core.call<PreferenceInput, Boolean>("settings.addSavedChannel", PreferenceInput(channel.id))) close() }
                        }.heightIn(min = 48.dp).padding(horizontal = 8.dp, vertical = 4.dp),
                        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
                    ) {
                        FtAvatar(channel.thumbnail, 40.dp)
                        ChannelName(channel, Modifier.weight(1f))
                        FtIcon("plus", null, Modifier.size(19.2.dp))
                    }
                }
            }
        }
    }
}

// --- What each subscription adds to the feed

@Immutable
@Serializable
private class SubscriptionChannels(
    val count: Int,
    val shownIds: List<String>,
    val showsNotifications: Boolean,
    val showsMembersOnly: Boolean,
    val channels: List<SubscriptionChannel>,
)

@Immutable
@Serializable
private data class SubscriptionChannel(
    val id: String,
    val name: String = "",
    val thumbnail: String? = null,
    val feedTypes: List<String> = emptyList(),
    val notificationFeedTypes: List<String> = emptyList(),
    /** `global`, `unlimited`, or a number of videos. */
    val limit: JsonPrimitive? = null,
    val showMembersOnly: Boolean = false,
    val hidesRefreshErrors: Boolean = false,
    /** The other site that it is followed on, whose channels only have a [limit], [hidesRefreshErrors] and [notifications]. */
    val platform: ChannelPlatform? = null,
    val notifications: List<FollowNotification> = emptyList(),
)

@Serializable
private class ChannelsUpdate(
    val channels: List<String>,
    val feedType: String? = null,
    val notifies: Boolean? = null,
    val enabled: Boolean? = null,
    val limit: JsonPrimitive? = null,
    val showMembersOnly: Boolean? = null,
    val showRefreshErrors: Boolean? = null,
) {
    fun forChannels(ids: List<String>) = ChannelsUpdate(ids, feedType, notifies, enabled, limit, showMembersOnly, showRefreshErrors)
}

/** The feed types with the message of their name and their icon. */
private val FEED_TYPES = listOf(Triple("videos", "Global.Videos", "video"), Triple("shorts", "Global.Shorts", "clapperboard"), Triple("live", "Global.Live", "tower-broadcast"), Triple("posts", "Global.Posts", "message"))

@Composable
internal fun SubscriptionChannelsPage() {
    val actions = LocalSettingsScope.current.actions
    var query by rememberSaveable { mutableStateOf("") }
    var limit by rememberSaveable { mutableIntStateOf(PAGE) }
    val selected = remember { mutableStateListOf<String>() }
    val state = rememberSlice<ListQuery, SubscriptionChannels>("settings.subscriptionChannels", ListQuery(rememberSettled(query).value, limit)).value ?: return
    val list = rememberLazyListState()
    LoadMoreAtEnd(list, { state.shownIds.size > limit }) { limit += PAGE }
    // The selection can also have channels that a search leaves out or that are not loaded yet.
    val chosen = if (selected.isEmpty()) emptyList() else selected.toSet().let { ids -> rememberSlice<List<SubscriptionChannel>>("settings.subscriptionPreferences").value.orEmpty().filter { it.id in ids } }
    fun update(change: ChannelsUpdate) = actions.run { tell("settings.updateSubscriptionChannels", change) }
    LazyColumn(Modifier.fillMaxSize().imePadding().ftScrollbar(list), list, pagePadding(40.dp, 26.dp), verticalArrangement = Arrangement.spacedBy(12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        item("tools") {
            Column(Modifier.widthIn(max = 720.dp), Arrangement.spacedBy(12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    SearchChannels(query, Modifier.weight(1f)) { query = it; limit = PAGE }
                    SettingsTree.loaded?.row("subscriptionChannelList")?.let { ListMarks(it, Modifier.padding(horizontal = 12.dp)) }
                }
                if (state.count > 0) Column(Modifier.fillMaxWidth().border(lineWidth(1.dp), Otx.colors.border, Otx.shapes.medium).padding(13.dp), Arrangement.spacedBy(12.dp)) {
                    Text(t("Profile.{number} selected", "number" to selected.size), Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = Otx.type.plain)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        SelectionButton(t("Profile.Select All"), "check", !selected.containsAll(state.shownIds), Modifier.weight(1f)) { selected += state.shownIds - selected.toSet() }
                        SelectionButton(t("Profile.Select None"), "xmark", selected.isNotEmpty(), Modifier.weight(1f)) { selected.clear() }
                    }
                    if (chosen.isNotEmpty()) {
                        HorizontalDivider(thickness = lineWidth(), color = Otx.colors.divider)
                        val (followed, subscribed) = chosen.partition { it.platform != null }
                        val hasBoth = followed.isNotEmpty() && subscribed.isNotEmpty()
                        Column(Modifier.widthIn(max = 600.dp).align(Alignment.CenterHorizontally)) {
                            if (hasBoth) PlatformHeading(listOf(YouTube), isCentered = true)
                            if (subscribed.isNotEmpty()) ChannelPreferences(subscribed, state, isCentered = true) { change -> update(change.forChannels(subscribed.map { it.id })) }
                            if (hasBoth) PlatformHeading(followed.mapNotNull { it.platform }.distinctBy { it.name }, isCentered = true)
                            if (followed.isNotEmpty()) FollowForm(followed.map { it.id }, sharedNotifications(followed), sharedLimit(followed), followed.any { it.hidesRefreshErrors }, isCentered = true)
                        }
                    }
                }
            }
        }
        if (state.channels.isEmpty()) {
            item("empty") { FtStatusMessage(t(if (state.count == 0) "Home Page.Nothing here yet" else "Settings.Channel Settings.No Matching Channels"), icon = if (state.count == 0) "users" else "magnifying-glass", compact = true) }
        }
        items(state.channels, { it.id }, { "channel" }) { channel ->
            val isSelected = channel.id in selected
            Column(Modifier.widthIn(max = 720.dp).channelCard(isSelected), Arrangement.spacedBy(12.dp)) {
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    val interactions = remember { MutableInteractionSource() }
                    Box(
                        Modifier.size(44.dp).toggleable(isSelected, interactions, indication = null, role = Role.Checkbox) { if (it) selected += channel.id else selected -= channel.id }
                            .semantics { contentDescription = channel.platform?.let { "${channel.name} (${it.name})" } ?: channel.name },
                        Alignment.Center,
                    ) { FtCheckboxMark(ToggleableState(isSelected), interactions) }
                    FtAvatar(channel.thumbnail, 40.dp)
                    Column(Modifier.weight(1f)) {
                        Text(channel.name, style = Otx.type.plain.copy(fontWeight = FontWeight.Medium))
                        channel.platform?.let { PlatformName(it) }
                    }
                }
                if (channel.platform == null) ChannelPreferences(listOf(channel), state) { update(it.forChannels(listOf(channel.id))) }
                else FollowForm(listOf(channel.id), channel.notifications, sharedLimit(listOf(channel)), channel.hidesRefreshErrors)
            }
        }
    }
}

/** What followed channels can notify about, and `mixed` where only some do. Not every site has all of it. */
private fun sharedNotifications(channels: List<SubscriptionChannel>) = channels.flatMap { it.notifications }.groupBy { it.id }.values.map { same ->
    if (same.all { it.state == same[0].state }) same[0] else same[0].copy(state = "mixed")
}.sortedBy { NOTIFICATION_ORDER.indexOf(it.id) }

private val NOTIFICATION_ORDER = listOf("live", "videos", "clips")

private fun sharedLimit(channels: List<SubscriptionChannel>): DailyLimit {
    val limit = channels.map { it.limit }.distinct().singleOrNull()
    val number = limit?.number?.toInt()
    return DailyLimit(if (number != null) "count" else limit?.text ?: "mixed", number, MAX_DAILY_VIDEOS)
}

/** The icon is at the end, where the button has room for it. */
@Composable
private fun SelectionButton(label: String, icon: String, enabled: Boolean, modifier: Modifier, onClick: () -> Unit) = FtButton(onClick, modifier, size = ButtonSize.ExtraSmall, enabled = enabled) {
    Text(label, Modifier.weight(1f), maxLines = 2)
    FtButtonIcon(icon)
}

/** The preferences of one or several channels, and `mixed` where they differ. */
@Composable
private fun ChannelPreferences(channels: List<SubscriptionChannel>, state: SubscriptionChannels, modifier: Modifier = Modifier, isCentered: Boolean = false, onChange: (ChannelsUpdate) -> Unit) {
    fun stateOf(isOn: (SubscriptionChannel) -> Boolean) = when (channels.count(isOn)) {
        0 -> "off"
        channels.size -> "on"
        else -> "mixed"
    }
    val types = FEED_TYPES.map { (type, name, icon) ->
        FeedTypeState(type, t(name), icon, stateOf { type in it.feedTypes }, if (state.showsNotifications) stateOf { type in it.notificationFeedTypes } else null)
    }
    PreferencesForm(
        SubscriptionPreferences(
            types, dailyLimit = sharedLimit(channels),
            membersOnly = if (state.showsMembersOnly) stateOf { it.showMembersOnly } else null,
        ),
        { type, notifies ->
            val now = types.first { it.id == type }
            onChange(ChannelsUpdate(emptyList(), type, notifies, enabled = (if (notifies) now.notifies else now.shown) != "on"))
        },
        { onChange(ChannelsUpdate(emptyList(), limit = it)) }, { onChange(ChannelsUpdate(emptyList(), showMembersOnly = it)) }, modifier,
        if (channels.size == 1 && channels[0].hidesRefreshErrors) ({ onChange(ChannelsUpdate(emptyList(), showRefreshErrors = true)) }) else null, isCentered,
    )
}
