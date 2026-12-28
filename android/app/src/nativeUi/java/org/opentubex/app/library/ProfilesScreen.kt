package org.opentubex.app.library

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.roundToInt
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import org.opentubex.app.browse.fullBleed
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtButtonGroup
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtSelect
import org.opentubex.app.design.FtTextField
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.RingedRipple
import org.opentubex.app.design.SelectOption
import org.opentubex.app.design.Tone
import org.opentubex.app.design.TooltipArea
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.startsTabKeys
import org.opentubex.app.design.tabKeys
import org.opentubex.app.design.userText
import org.opentubex.app.items.ActiveTabNavigator
import org.opentubex.app.items.Effects
import org.opentubex.app.items.ErrorMessage
import org.opentubex.app.items.ItemGrid
import org.opentubex.app.items.ItemGridScope
import org.opentubex.app.items.ItemList
import org.opentubex.app.items.ItemScroll
import org.opentubex.app.items.act
import org.opentubex.app.items.cards.BUBBLE_SIZE
import org.opentubex.app.items.cards.ChannelBubble
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.items.rememberItemScroll
import org.opentubex.app.items.rememberPageSlice
import org.opentubex.app.items.sheets.ProfileChipPicture
import org.opentubex.app.model.ChannelPicker
import org.opentubex.app.model.PageInput
import org.opentubex.app.model.PagesInput
import org.opentubex.app.model.Profile
import org.opentubex.app.model.ProfileChannels
import org.opentubex.app.model.ProfileChannelsInput
import org.opentubex.app.model.ProfileChip
import org.opentubex.app.model.ProfileEditor
import org.opentubex.app.model.Profiles
import org.opentubex.app.settings.LocalPageInsets
import org.opentubex.app.shell.PagePreview
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.panels.rememberProfileSearch
import org.opentubex.app.shell.rememberSlice

@Serializable
private data class ChannelSearch(val page: String, val query: String)

/** [ids] is `all`, `none`, or the IDs of channels to toggle. */
@Serializable
private data class SelectInput(val page: String, val list: String, val ids: JsonElement)

@Serializable
private data class SourceInput(val page: String, val id: String)

private const val CORE_PAGE = "profile-manager"
/** Stands for a profile that is not there yet. */
private const val NEW = ""

/** Creates, edits and deletes profiles, and chooses their channels. It fills the settings window, which has no page of a tab. */
@Composable
internal fun ProfilesScreen() {
    val profiles = rememberSlice<Profiles?>("profiles.list", null)
    var opened by rememberSaveable { mutableStateOf<String?>(null) }
    var tab by rememberSaveable { mutableStateOf("customization") }
    // Another device or the button below can delete the opened one.
    if (profiles != null && opened != null && opened != NEW && profiles.profiles.none { it.id == opened }) opened = null
    BackHandler(enabled = opened != null) { opened = null }
    var attempt by remember { mutableIntStateOf(0) }
    var loadError by remember { mutableStateOf<String?>(null) }
    // The draft stays when the editor is not in view, such as while the channels are.
    val draft by produceState<ProfileDraft?>(null, opened, attempt) {
        value = null
        loadError = null
        val id = opened ?: return@produceState
        try {
            value = ProfileDraft(Core.call<EditProfile, ProfileEditor>("profiles.edit", EditProfile(id.takeIf { it != NEW })))
        } catch (error: CoreException) {
            if (error.isRestart) attempt++ else loadError = error.message.orEmpty()
        }
    }
    val insets = LocalPageInsets.current
    val listsChannels = tab == "subscriptions" && opened != null && opened != NEW
    val manager = @Composable {
        if (opened == NEW) Row(Modifier.fillMaxWidth().padding(bottom = 5.dp).heightIn(min = 31.dp), Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
            FtIcon("user-plus", null, Modifier.size(28.8.dp), Otx.colors.text)
            Text(t("Profile.Create New Profile"), Modifier.weight(1f, fill = false).semantics { heading() }, textAlign = TextAlign.Center, style = Otx.type.pageTitle)
        } else ProfileList(profiles ?: Profiles(), opened) { opened = if (it == opened) null else it }
        val tabs = RoundedCornerShape(24.dp * Otx.shapes.roundness)
        val line = Otx.colors.divider
        if (opened != null && opened != NEW) Row(Modifier.padding(top = 15.dp).columnWidth().height(IntrinsicSize.Min).clip(tabs).border(lineWidth(1.dp), line, tabs).selectableGroup().tabKeys(listOf("customization", "subscriptions"), tab) { tab = it }) {
            ProfileTab("customization", "palette", t("Profile.Customization"), tab == "customization", Modifier.weight(1f).fillMaxHeight()) { tab = "customization" }
            Spacer(Modifier.width(lineWidth(1.dp)).fillMaxHeight().background(line))
            ProfileTab("subscriptions", "users", t("Profile.Manage Profile Subscriptions"), tab == "subscriptions", Modifier.weight(1f).fillMaxHeight()) { tab = "subscriptions" }
        }
    }
    if (listsChannels) return ChannelsOfProfile(opened!!, insets) { Column(Modifier.fillMaxWidth()) { manager() } }
    val scroll = rememberScrollState()
    Column(
        Modifier.fillMaxSize().imePadding().ftScrollbar(scroll).verticalScroll(scroll).padding(start = 20.dp, top = 20.dp, end = 20.dp, bottom = 20.dp + insets.calculateBottomPadding()),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(Modifier.widthIn(max = 1000.dp)) {
            manager()
            if (opened != null) draft?.let { ProfileEditorCard(it, Modifier.padding(top = 15.dp), onDone = { if (opened == NEW) opened = null }) { opened = null } }
                ?: loadError?.let { ErrorMessage(it, { attempt++ }, Modifier.padding(top = 15.dp)) }
                ?: Box(Modifier.fillMaxWidth().padding(40.dp), Alignment.Center) { FtLoader() }
        }
    }
}

/** One of two halves of a pill, with its icon above the label where that needs the width. */
@Composable
private fun ProfileTab(id: String, icon: String, label: String, isSelected: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val colors = Otx.colors
    val content = if (isSelected) colors.token("tab-selected-label", colors.text) else colors.textSecondary
    val iconColor = if (isSelected) content else colors.primary
    val frame = modifier
        .background(if (isSelected) colors.token("tab-tint", colors.primary).copy(alpha = 0.2f) else Color.Transparent)
        .selectable(isSelected, null, RingedRipple(RectangleShape), role = Role.Tab, onClick = onClick)
        .startsTabKeys(id)
    val style = Otx.type.plain.copy(fontWeight = FontWeight.Medium, lineHeight = 20.sp, textAlign = TextAlign.Center)
    if (Otx.window.width > 480.dp) Row(frame.heightIn(min = 48.dp).padding(horizontal = 12.dp), Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
        FtIcon(icon, null, Modifier.size(19.2.dp), iconColor)
        Text(label, color = content, maxLines = 1, overflow = TextOverflow.Ellipsis, style = style)
    } else Column(frame.heightIn(min = 68.dp).padding(8.dp), Arrangement.spacedBy(5.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
        FtIcon(icon, null, Modifier.size(19.2.dp), iconColor)
        Text(label, color = content, maxLines = 2, overflow = TextOverflow.Ellipsis, style = style)
    }
}

@Serializable
private data class EditProfile(val id: String?)

@Composable
private fun ProfileList(profiles: Profiles, opened: String?, onOpen: (String) -> Unit) = Column(
    Modifier.columnWidth(32.dp).plainCard().padding(16.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
) {
    val search = rememberProfileSearch(profiles.profiles)
    if (profiles.searchable) FtTextField(
        search.query, { search.query = it }, t("Profile.Search Profiles"), Modifier.fillMaxWidth().padding(top = 7.dp, bottom = 15.dp),
        placeholder = t("Form Inputs.Search Text Hint"), icon = "magnifying-glass", clearable = true, maxLength = 255,
    )
    val shown = if (profiles.searchable) profiles.profiles.filter { search.shows(it.id) } else profiles.profiles
    if (profiles.searchable && shown.isEmpty()) Text(t("No matches"), Modifier.padding(bottom = 15.dp).semantics { liveRegion = LiveRegionMode.Polite }, Otx.colors.textTertiary, style = Otx.type.body)
    FlowRow(Modifier.widthIn(max = 1000.dp), Arrangement.spacedBy(16.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(16.dp)) {
        for (profile in shown) Bubble(profile.name, isOpened = profile.id == opened, { onOpen(profile.id) }, badges = {
            if (profile.separate) FtIcon("user-lock", t("Profile.Separate Profile"), Modifier.size(14.3.dp), Otx.colors.textTertiary)
            if (profile.ownSettings) FtIcon("circle-user", t("Profile.Own Settings"), Modifier.size(14.3.dp), Otx.colors.textTertiary)
        }) { ProfileChipPicture(ProfileChip(profile.id, profile.name, profile.icon, profile.initial, profile.background, profile.foreground), 70.dp) }
        Bubble(t("Profile.Create New Profile"), isOpened = false, { onOpen(NEW) }) {
            Box(Modifier.size(70.dp), Alignment.Center) { FtIcon("user-plus", null, Modifier.size(42.dp), Otx.colors.text) }
        }
    }
}

/** A card without the glow of others, which the window behind shows already. */
@Composable
internal fun Modifier.plainCard(): Modifier = background(Otx.colors.card, Otx.shapes.medium)

/** How much of the page the cards take. */
private val columnShare @Composable @ReadOnlyComposable get() = if (Otx.window.isNarrow) 0.9f else 0.85f

/** As wide as [columnShare] says, with [padding] more for the insides of a card. */
@Composable
private fun Modifier.columnWidth(padding: Dp = 0.dp): Modifier {
    val share = columnShare
    return layout { measurable, constraints ->
        val width = (constraints.maxWidth * share + padding.toPx()).roundToInt().coerceAtMost(constraints.maxWidth)
        val placeable = measurable.measure(constraints.copy(minWidth = width, maxWidth = width))
        layout(constraints.maxWidth, placeable.height) { placeable.place((constraints.maxWidth - width) / 2, 0) }
    }
}

/** A round picture above a name, which can be pressed. */
@Composable
private fun Bubble(
    name: String,
    isOpened: Boolean,
    onClick: () -> Unit,
    badges: @Composable () -> Unit = {},
    picture: @Composable () -> Unit,
) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val rest = if (isOpened) colors.primary.copy(alpha = 0.16f) else Color.Transparent
    Column(
        Modifier
            .width(120.dp)
            .pressSurface(interactions, PressStyle(rest, PressStyle.stateLayer(rest, colors.text, 0.08f), PressStyle.stateLayer(rest, colors.text, 0.12f), 8.dp * Otx.shapes.roundness, 4.dp * Otx.shapes.roundness, focus = colors.primary), isOpened)
            .clickable(interactions, indication = null, role = Role.Button, onClick = onClick)
            .semantics { selected = isOpened }
            .heightIn(min = 155.dp)
            .padding(start = 10.dp, top = 30.dp, end = 10.dp, bottom = 8.dp),
        Arrangement.spacedBy(5.dp),
        Alignment.CenterHorizontally,
    ) {
        picture()
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
            TooltipArea(name, Modifier.weight(1f, fill = false)) { Text(name, maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center, style = Otx.type.supporting.copy(lineHeight = 21.sp).userText()) }
            badges()
        }
    }
}

// --- The channels of a profile

/** The channels that it has, and those that it can take from other profiles. */
@Composable
private fun ChannelsOfProfile(profile: String, insets: PaddingValues, manager: @Composable () -> Unit) {
    val page = "$CORE_PAGE/$profile"
    DisposableEffect(page) { onDispose { act("page.close", PagesInput(listOf(page))) } }
    val state = rememberPageSlice<ProfileChannelsInput, ProfileChannels>("profiles.channels", ProfileChannelsInput(page, profile))
    val own = rememberItemList(state?.own?.list)
    val others = rememberItemList(state?.others?.list)
    val navigator = remember { ActiveTabNavigator }
    val scroll = rememberItemScroll(profile)
    BoxWithConstraints {
        val margin = (maxWidth - 40.dp) * ((1 - columnShare) / 2)
        val padding = PaddingValues(start = 20.dp + margin, top = 20.dp, end = 20.dp + margin, bottom = 20.dp + insets.calculateBottomPadding())
        ItemGrid(Modifier.imePadding().pickerCards(scroll, margin), scroll = scroll, contentPadding = padding, actions = rememberItemActions(navigator)) {
            item("manager") { Box(Modifier.fullBleed(margin)) { manager() } }
            if (state == null) return@ItemGrid item("loading") { Box(Modifier.fillMaxWidth().padding(40.dp), Alignment.Center) { FtLoader() } }
            item("search") {
                val text = rememberTypedText(state.query) { act("profiles.searchChannels", ChannelSearch(page, it)) }
                FtTextField(text.value, text::type, t("Channels.Search bar placeholder"), Modifier.fillMaxWidth().padding(top = 13.dp, bottom = 15.dp), placeholder = t("Form Inputs.Search Text Hint"), icon = "magnifying-glass", clearable = true, maxLength = 255)
            }
            val isSearching = state.query.isNotBlank()
            picker("own", state.own, own, page, canSelect = state.canRemove, isSearching) {
                FtButton(t("Profile.Delete Selected"), { Effects.call("profiles.removeSelected", PageInput(page), navigator) }, icon = "trash", tone = Tone.Destructive, enabled = state.own.selectedCount > 0)
            }
            state.others?.let { picker ->
                picker("others", picker, others, page, canSelect = state.canRemove, isSearching, filter = {
                    FtSelect(t("Profile.Profile Filter"), picker.sources.map { SelectOption(it.value, it.label) }, picker.source.orEmpty(), { act("profiles.setSource", SourceInput(page, it)) }, Modifier.fillMaxWidth(), icon = "filter")
                }) {
                    FtButton(t("Profile.Add Selected To Profile"), { act("profiles.addSelected", PageInput(page)) }, icon = "plus", tone = Tone.Primary, enabled = picker.selectedCount > 0)
                }
            }
        }
    }
}

/** Draws the cards of the lists, from the heading to the end of each, as their rows are items of their own. */
@Composable
private fun Modifier.pickerCards(scroll: ItemScroll, margin: Dp): Modifier {
    val color = Otx.colors.card
    val shape = Otx.shapes.medium
    return clipToBounds().drawBehind {
        val info = scroll.grid.layoutInfo
        // Beyond the edges, where corners don't show.
        val beyond = 32.dp.toPx()
        val inset = (margin + 4.dp).toPx()
        fun draw(top: Float, bottom: Float) = translate(inset, top) { drawOutline(shape.createOutline(Size(size.width - 2 * inset, bottom - top), layoutDirection, this), color) }
        var top: Float? = if (info.visibleItemsInfo.isEmpty()) null else -beyond
        for (item in info.visibleItemsInfo) {
            val key = item.key.toString()
            val y = (item.offset.y + info.beforeContentPadding).toFloat()
            when {
                key in ABOVE_LISTS -> top = null
                key.endsWith(":heading") -> top = y
                key.endsWith(":end") -> {
                    draw(top ?: -beyond, y + item.size.height)
                    top = null
                }
            }
        }
        top?.let { draw(it, size.height + beyond) }
    }
}

private val ABOVE_LISTS = listOf("manager", "search", "loading")

private fun ItemGridScope.picker(
    list: String,
    picker: ChannelPicker,
    channels: ItemList?,
    page: String,
    canSelect: Boolean,
    isSearching: Boolean,
    filter: (@Composable () -> Unit)? = null,
    action: @Composable () -> Unit,
) {
    val selects = canSelect && channels?.isEmpty == false
    val buttons = @Composable { modifier: Modifier ->
        FtButtonGroup(modifier.fillMaxWidth(), gap = 12.dp, margin = 0.dp) {
            FtButton(t("Profile.Select All"), { act("profiles.selectChannels", SelectInput(page, list, JsonPrimitive("all"))) }, icon = "check", enabled = !picker.allSelected)
            FtButton(t("Profile.Select None"), { act("profiles.selectChannels", SelectInput(page, list, JsonPrimitive("none"))) }, icon = "xmark", enabled = picker.selectedCount > 0)
            action()
        }
    }
    item("$list:heading") {
        Column(Modifier.fillMaxWidth().padding(top = if (filter == null) 18.dp else 15.dp, bottom = 16.dp), Arrangement.spacedBy(16.dp), Alignment.CenterHorizontally) {
            filter?.invoke()
            if (selects) Text(picker.selectedText, style = Otx.type.plain)
            if (selects && filter == null) buttons(Modifier)
        }
    }
    if (channels == null || channels.isEmpty) item("$list:empty") {
        Text(if (isSearching) t("Settings.Channel Settings.No Matching Channels") else picker.emptyText ?: t("Channels.Empty"), Modifier.fillMaxWidth(), textAlign = TextAlign.Center, style = Otx.type.plain)
    } else {
        tiles(channels, BUBBLE_SIZE, 0.dp, spreads = true) { item, _ ->
            // Without a selection they lead to the channel.
            ChannelBubble(
                item.title, item.thumbnail,
                { if (canSelect) act("profiles.selectChannels", SelectInput(page, list, buildJsonArray { add(item.id) })) else ActiveTabNavigator.open(Route(item.route ?: "/channel/${item.id}"), PagePreview(item.title, avatar = item.thumbnail)) },
                selected = if (canSelect) item.selected else null,
            )
        }
        more(channels, t("Channels.Load More Channels"))
    }
    // The buttons of the other channels follow them, as their card starts with the filter.
    item("$list:end") { if (selects && filter != null) buttons(Modifier.padding(vertical = 16.dp)) else Spacer(Modifier.height(16.dp)) }
}
