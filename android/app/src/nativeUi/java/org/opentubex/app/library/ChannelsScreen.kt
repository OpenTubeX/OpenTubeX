package org.opentubex.app.library

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.triStateToggleable
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import org.opentubex.app.browse.HeaderSelect
import org.opentubex.app.core.formatNumber
import org.opentubex.app.core.t
import org.opentubex.app.design.FieldAction
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtButtonIcon
import org.opentubex.app.design.FtCheckboxMark
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.Tone
import org.opentubex.app.design.TooltipArea
import org.opentubex.app.design.cardBackground
import org.opentubex.app.design.focusRing
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.userText
import org.opentubex.app.items.cardKeys
import org.opentubex.app.items.ChannelTarget
import org.opentubex.app.items.Effects
import org.opentubex.app.items.EmptyMessage
import org.opentubex.app.items.FollowButton
import org.opentubex.app.items.ItemGrid
import org.opentubex.app.items.ItemIcon
import org.opentubex.app.items.ItemPage
import org.opentubex.app.items.ItemReorder
import org.opentubex.app.items.OwnSearch
import org.opentubex.app.items.PageCard
import org.opentubex.app.items.SubscribeButton
import org.opentubex.app.items.act
import org.opentubex.app.items.cards.IconText
import org.opentubex.app.items.cards.WrapRow
import org.opentubex.app.items.cards.clickableLink
import org.opentubex.app.items.coreId
import org.opentubex.app.items.leavesUpAndDown
import org.opentubex.app.items.pageLink
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.items.rememberItemScroll
import org.opentubex.app.items.rememberPageSlice
import org.opentubex.app.items.sheets.GroupInput
import org.opentubex.app.items.sheets.showGroupEditor
import org.opentubex.app.items.sheets.showGroupsPrompt
import org.opentubex.app.items.sheets.showSubscriptionSettings
import org.opentubex.app.model.ChannelSearchField
import org.opentubex.app.model.ChannelsInput
import org.opentubex.app.model.Choice
import org.opentubex.app.model.Effect
import org.opentubex.app.model.EmptyState
import org.opentubex.app.model.ListItem
import org.opentubex.app.model.PageInput
import org.opentubex.app.model.PlatformName
import org.opentubex.app.model.RowGroups
import org.opentubex.app.model.Select
import org.opentubex.app.model.SubscribedChannels
import org.opentubex.app.model.SubscriptionRow
import org.opentubex.app.shell.keys.tile
import org.opentubex.app.shell.LocalOverlays
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.PromptButton
import org.opentubex.app.shell.pages.PageState

@Serializable
private data class ChannelQuery(val page: String, val query: String)

@Serializable
private data class ChooseChannelPlatform(val page: String, val platform: String)

@Serializable
private data class InactiveFor(val page: String, val days: Int)

@Serializable
private data class ListView(val page: String, val list: Boolean)

@Serializable
private data class MoveChannel(val page: String, val key: String, val order: List<String>)

@Serializable
private data class SelectChannels(val page: String, val keys: List<String>, val selected: Boolean)

@Serializable
private data class ChannelThumbnail(val id: String)

@Serializable
private data class RemoveFeeds(val urls: List<String>)

private const val NAME_ASCENDING = "name_ascending"
private const val NAME_DESCENDING = "name_descending"
private const val UPLOAD_NEWEST = "last_upload_descending"
private const val UPLOAD_OLDEST = "last_upload_ascending"

/** The channels, podcasts and feeds that the user follows. */
@Composable
internal fun ChannelsScreen(page: PageState) {
    val id = page.coreId()
    val query = page.route.query
    val input = ChannelsInput(id, query["platform"], query["searchQueryText"], query["inactiveFor"]?.toIntOrNull())
    val state = rememberPageSlice<ChannelsInput, SubscribedChannels>("channels.page", input, key = id)
    val list = rememberItemList(state?.list)
    val reorder = if (state?.canReorder == true) ItemReorder { key, _, order -> act("channels.move", MoveChannel(id, key, order)) } else null
    val isListView = state?.isListView == true
    val isPhone = Otx.window.isNarrow
    val scroll = rememberItemScroll()
    OwnSearch(scroll)
    PageCard {
        ItemGrid(page = ItemPage.Other, scroll = scroll) {
            item("header") { ChannelsHeader(id, state, list?.count ?: 0) }
            if (state != null && state.groups.isNotEmpty()) item("groups") { GroupBar("subscription", state.groups, state.group, Modifier.padding(top = 16.dp, bottom = 7.dp)) }
            if (state != null && isListView && (list?.isEmpty == false || state.selection.ids.isNotEmpty())) {
                item("gap") { Spacer(Modifier.height(17.dp)) }
                stickyItem("columns") { ListHeader(id, state, hasRows = list?.isEmpty == false) }
            } else item("gap") { Spacer(Modifier.height(if (isPhone) 24.dp else 32.dp)) }
            val empty = state?.empty
            when {
                state == null || list == null -> skeletons()
                empty != null -> item("empty") {
                    EmptyMessage(EmptyState(empty.icon, empty.message, empty.description.ifEmpty { null }, action = if (empty.canImport) "import" else null)) {
                        FtButton(t("Settings.Data Settings.Import Subscriptions"), { Effects.run(Effect.Settings("data")) }, icon = "import")
                    }
                }
                list.isEmpty -> if (state.query.isNotBlank() && state.search.addLabel == null) item("empty") { FtStatusMessage(t("Settings.Channel Settings.No Matching Channels"), icon = "magnifying-glass") }
                isListView -> {
                    rows(list, reorder) { item, _ -> ChannelRow(id, item) }
                    more(list, t("Channels.Load More Channels"))
                }
                else -> {
                    tiles(list, if (isPhone) 184.dp else 240.dp, if (isPhone) 24.dp else 40.dp, reorder) { item, _ -> ChannelTile(item) }
                    more(list, t("Channels.Load More Channels"))
                }
            }
        }
    }
}

@Composable
private fun ChannelsHeader(id: String, state: SubscribedChannels?, count: Int) {
    val overlays = LocalOverlays.current
    val scope = rememberCoroutineScope()
    val search = state?.search ?: ChannelSearchField()
    // The page's own query lags behind the typing, and several letters at once would look like a paste.
    var typed by remember(id) { mutableStateOf("") }
    LaunchedEffect(state?.query) { if (typed.isEmpty() || state?.query.isNullOrEmpty()) typed = state?.query.orEmpty() }
    val offersGroup = state?.canCreateGroup == true && state.groups.isEmpty()
    // A button on its own needs no row of its own.
    val hasActions = count > 0 || offersGroup
    val platforms = @Composable { isWide: Boolean ->
        if (state != null && state.platforms.isNotEmpty()) PlatformControl(state.platforms, state.platform, isWide) { act("channels.selectPlatform", ChooseChannelPlatform(id, it)) }
    }
    LibraryHeader(
        "user-check", t("Channels.Title"),
        search = LibrarySearch(
            search.placeholder.ifEmpty { t("Channels.Search bar placeholder") }, state?.query.orEmpty(),
            onQuery = { text ->
                // An address that was pasted is followed right away.
                val isPasted = text.length > typed.length + 8 && text.trim().let { it.startsWith("https://") || it.startsWith("http://") }
                typed = text
                scope.launch {
                    ask<ChannelQuery, JsonElement>("channels.search", ChannelQuery(id, text))
                    if (isPasted) ask<PageInput, JsonElement>("channels.add", PageInput(id))
                }
            },
            startsOpen = search.open,
            action = search.addLabel?.let { FieldAction("plus", it) { act("channels.add", PageInput(id)) } },
            isBusy = search.adding,
        ),
        sort = state?.sort?.takeIf { count > 1 || state.query.isNotEmpty() },
        onSort = { act("channels.sort", OrderInput(it)) },
        pill = if (count > 0) formatNumber(count) to state?.count.orEmpty() else null,
        controls = {
            val activity = state?.activity
            // The filter stays removable however few channels it leaves.
            if (activity != null && (count > 1 || activity.value != "0")) {
                val name = if (activity.value == "0") t("Channels.Activity") else activity.options.find { it.value == activity.value }?.label.orEmpty()
                HeaderButton("clock", name, selected = activity.value != "0") { overlays.choose(t("Channels.Activity"), activity) { act("channels.setInactiveFor", InactiveFor(id, it.toInt())) } }
            }
            if (!hasActions) platforms(false)
        },
        place = ActionsPlace.Apart,
        actions = if (state == null || !hasActions) null else ({
            if (count > 0) HeaderButton(if (state.isListView) "border-all" else "list", t(if (state.isListView) "Channels.Grid View" else "Channels.List View")) { act("channels.setView", ListView(id, !state.isListView)) }
            // The bar of groups offers this once there is one.
            if (offersGroup) HeaderButton("layer-group", t("Subscription Groups.New Group")) { showGroupEditor(GroupInput("subscription")) }
            platforms(Otx.window.pageWidth > 520.dp)
        }),
    )
}

@Composable
private fun PlatformControl(platforms: List<PlatformName>, selected: String, isWide: Boolean, onSelect: (String) -> Unit) {
    val label = t("Subscriptions.Platforms.Platform")
    val choice = Select(selected, options = platforms.map { Choice(it.id, it.name, it.icon) })
    if (isWide) return HeaderSelect(label, choice, onSelect, Modifier.width(190.dp))
    val overlays = LocalOverlays.current
    val current = platforms.find { it.id == selected }
    HeaderButton(current?.icon ?: "globe", "$label: ${current?.name.orEmpty()}") { overlays.choose(label, choice, onSelect) }
}

/** Its picture, name and button. */
@Composable
private fun ChannelTile(item: ListItem) {
    val row = item.subscription ?: return
    val stop = rememberStop(item)
    Column(Modifier.fillMaxWidth().focusRing(stop.interactions, 12.dp * Otx.shapes.roundness).then(stop.frame).padding(8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
        Column(stop.content, Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
            Picture(item, if (Otx.window.isNarrow) 80.dp else 120.dp)
            Column(Modifier.fillMaxWidth().padding(horizontal = 4.dp), Arrangement.spacedBy(4.dp), Alignment.CenterHorizontally) {
                TooltipArea(item.title) {
                    Text(item.title, maxLines = 3, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center, style = Otx.type.body.copy(fontSize = 17.6.sp, lineHeight = 22.9.sp).userText())
                }
                Details(item, row)
                row.lastUpload?.let { Text(it, color = Otx.colors.textTertiary, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.supporting.copy(fontSize = 13.sp)) }
            }
        }
        if (row.canUnsubscribe) FollowControl(item, row, Modifier.padding(vertical = 5.dp))
    }
}

/** What people call it, and where it is from when several platforms are listed. */
@Composable
private fun Details(item: ListItem, row: SubscriptionRow) {
    item.description?.let { handle ->
        TooltipArea(handle) { Text(handle, color = Otx.colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.plainSmall.userText()) }
    }
    row.platformLabel?.let { IconText(it.icon ?: "globe", it.name, Otx.type.supporting.copy(fontSize = 13.sp), Otx.colors.textTertiary) }
}

@Composable
private fun Picture(item: ListItem, size: Dp) = FtAvatar(
    item.thumbnail, size, fallbackIcon = item.placeholderIcon ?: "circle-user",
    onFailed = { if (item.subscription?.platform == "youtube") act("channels.thumbnailFailed", ChannelThumbnail(item.id)) },
)

/** What takes the focus of a channel, whose ring goes around all of it. */
private class ChannelStop(val interactions: MutableInteractionSource, val frame: Modifier, val content: Modifier)

/**
 * The arrow keys of a keyboard go from channel to channel, as its button is inside of what has the focus. A remote
 * also stops at the button, which is therefore beside that.
 */
@Composable
private fun rememberStop(item: ListItem): ChannelStop {
    val interactions = remember { MutableInteractionSource() }
    val open = Modifier.openChannel(item, interactions)
    return if (LocalShellLayout.current.isTv) ChannelStop(interactions, Modifier, open) else ChannelStop(interactions, open, Modifier)
}

@Composable
private fun Modifier.openChannel(item: ListItem, interactions: MutableInteractionSource): Modifier {
    val actions = rememberItemActions()
    val route = item.route ?: return this
    val platform = item.subscription?.platform
    val menu = {
        // Feeds are no channels.
        if (platform == "rss") actions.openLinkMenu(pageLink(route, item.title, item.thumbnail))
        else actions.openChannelMenu(ChannelTarget(item.id, item.title, item.thumbnail, platform.takeIf { it != "youtube" }, item.url))
    }
    return tile(isVideo = false).cardKeys(menu, onMark = null).leavesUpAndDown().clickableLink(interactions, menu) { actions.openRoute(route, item.title, item.thumbnail) }
}

@Composable
private fun FollowControl(item: ListItem, row: SubscriptionRow, modifier: Modifier = Modifier, showsLabel: Boolean = true) = when (row.platform) {
    "youtube" -> SubscribeButton(item.id, item.title, modifier, item.thumbnail, item.description, opensOptions = false)
    // A feed stops being followed from its button, like a channel on another platform.
    "rss" -> {
        val label = t("Subscriptions.Platforms.Following")
        FtButton(
            { act("channels.removeFeeds", RemoveFeeds(listOf(item.id))) }, if (showsLabel) modifier else modifier.width(48.dp).semantics { contentDescription = label }, tone = Tone.Primary,
        ) {
            FtButtonIcon("check")
            if (showsLabel) Text(label, maxLines = 1)
        }
    }
    else -> FollowButton(row.platform, item.id, modifier)
}

// --- The list view, whose channels can be selected

/** Sorts by its columns, or acts on the selected channels, for which it stays in sight. */
@Composable
private fun ListHeader(id: String, state: SubscribedChannels, hasRows: Boolean) {
    val selection = state.selection
    val count = selection.ids.size
    val divider = Otx.colors.divider
    val pill = Otx.colors.primary.copy(alpha = 0.18f).compositeOver(Otx.colors.card)
    Row(
        Modifier
            .fillMaxWidth()
            .cardBackground(RectangleShape)
            .drawBehind {
                if (count == 0) drawRect(divider, Offset(0f, size.height - 1.dp.toPx()), Size(size.width, 1.dp.toPx()))
                else drawRoundRect(pill, Offset(0f, 3.dp.toPx()), Size(size.width, size.height - 6.dp.toPx()), CornerRadius(size.height / 2))
            }
            .heightIn(min = 57.dp)
            .padding(start = checkInset(), end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val toggle = when (selection.all) {
            "on" -> ToggleableState.On
            "mixed" -> ToggleableState.Indeterminate
            else -> ToggleableState.Off
        }
        CheckCell(t("Profile.Select All"), toggle, isEnabled = hasRows) { act("channels.toggleAll", PageInput(id)) }
        val isNarrow = Otx.window.isNarrow
        if (count > 0) {
            Spacer(Modifier.width(if (isNarrow) 6.dp else 10.dp))
            Text(selection.text.orEmpty(), Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite }, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.label.copy(fontWeight = FontWeight.SemiBold))
            FtIconButton("xmark", t("Profile.Select None"), { act("channels.clearSelection", PageInput(id)) }, size = 44.dp)
            FtIconButton("layer-group", t("Subscription Groups.Groups"), { showGroupsPrompt(selection.ids, selection.text.orEmpty()) }, size = 44.dp)
            if (selection.hasSettings) FtIconButton("sliders", t("Channel.Subscription settings"), { showSubscriptionSettings(selection.ids, selection.text.orEmpty()) }, size = 44.dp)
            if (selection.canUnsubscribe) FtIconButton("trash", t("Channel.Unsubscribe"), { Effects.call("channels.unsubscribeSelected", PageInput(id)) }, size = 44.dp, tint = Otx.colors.errorText)
            return@Row
        }
        // Above the names of the channels.
        Spacer(Modifier.width(if (isNarrow) 46.dp else 62.dp))
        val sort = state.sort.value
        ColumnSort(t("Channels.Channel Column"), if (sort == NAME_ASCENDING) "arrow-down-a-z" else if (sort == NAME_DESCENDING) "arrow-down-z-a" else null) {
            act("channels.sort", OrderInput(if (sort == NAME_ASCENDING) NAME_DESCENDING else NAME_ASCENDING))
        }
        Spacer(Modifier.width(8.dp))
        ColumnSort(t("Channels.Activity"), if (sort == UPLOAD_NEWEST) "arrow-down-wide-short" else if (sort == UPLOAD_OLDEST) "arrow-down-short-wide" else null) {
            act("channels.sort", OrderInput(if (sort == UPLOAD_NEWEST) UPLOAD_OLDEST else UPLOAD_NEWEST))
        }
    }
}

@Composable
private fun ColumnSort(label: String, icon: String?, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val color = if (icon == null) Otx.colors.textSecondary else Otx.colors.text
    Row(
        Modifier
            .heightIn(min = 48.dp)
            .pressSurface(interactions, PressStyle(Color.Transparent, Otx.colors.pressed, Otx.colors.pressed, 24.dp * Otx.shapes.roundness, 12.dp * Otx.shapes.roundness, focus = Otx.colors.primary))
            .clickable(interactions, indication = null, role = Role.Button, onClick = onClick)
            .semantics { selected = icon != null }
            .padding(horizontal = 8.dp),
        Arrangement.spacedBy(6.dp),
        Alignment.CenterVertically,
    ) {
        Text(label, color = color, maxLines = 1, style = Otx.type.label.copy(fontWeight = FontWeight.SemiBold))
        if (icon != null) FtIcon(icon, null, Modifier.size(17.5.dp, 16.8.dp), color)
    }
}

/** Beside the checkboxes, which reach past their column. */
@Composable
private fun checkInset() = if (Otx.window.isNarrow) 10.dp else 18.dp

/** A checkbox as large as a touch target, which only screen readers get the label of. */
@Composable
internal fun CheckCell(label: String, state: ToggleableState, modifier: Modifier = Modifier, isEnabled: Boolean = true, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    Box(
        modifier
            .size(48.dp)
            .focusRing(interactions, 12.dp * Otx.shapes.roundness)
            .triStateToggleable(state, interactions, indication = null, enabled = isEnabled, role = Role.Checkbox, onClick = onClick)
            .semantics { contentDescription = label },
        Alignment.Center,
    ) { FtCheckboxMark(state, interactions, Modifier.alpha(if (isEnabled) 1f else 0.38f)) }
}

@Composable
private fun ChannelRow(id: String, item: ListItem) {
    val row = item.subscription ?: return
    val divider = Otx.colors.divider
    val tint = Otx.colors.primary.copy(alpha = 0.1f)
    val isNarrow = Otx.window.isNarrow
    val stop = rememberStop(item)
    Row(
        Modifier
            .fillMaxWidth()
            .focusRing(stop.interactions, 0.dp)
            .then(stop.frame)
            .drawBehind {
                if (row.selected) drawRect(tint)
                drawRect(divider, Offset(0f, size.height - 1.dp.toPx()), Size(size.width, 1.dp.toPx()))
            }
            .padding(start = checkInset(), top = 6.dp, end = if (isNarrow) 9.dp else 13.dp, bottom = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val check = @Composable { CheckCell(item.title, ToggleableState(row.selected)) { act("channels.select", SelectChannels(id, listOf(item.key), !row.selected)) } }
        val channel = @Composable { modifier: Modifier ->
            Row(modifier.padding(start = if (isNarrow) 6.dp else 10.dp).then(stop.content), Arrangement.spacedBy(if (isNarrow) 8.dp else 12.dp), Alignment.CenterVertically) {
                Picture(item, if (isNarrow) 40.dp else 48.dp)
                Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                    TooltipArea(item.title) { Text(item.title, maxLines = 2, overflow = TextOverflow.Ellipsis, style = Otx.type.field.userText()) }
                    if (!isNarrow) Details(item, row) else row.platformLabel?.let { IconText(it.icon ?: "globe", it.name, Otx.type.supporting.copy(fontSize = 13.sp), Otx.colors.textTertiary) }
                    row.groups?.let { GroupNames(it) }
                }
            }
        }
        val follow = @Composable { modifier: Modifier -> if (row.canUnsubscribe) FollowControl(item, row, modifier.padding(start = if (isNarrow) 13.dp else 17.dp, top = 5.dp, bottom = 5.dp), showsLabel = !isNarrow) }
        if (isNarrow) Column {
            // Beside the texts of a phone only the button's icons have room, and the status needs the whole width.
            Row(verticalAlignment = Alignment.CenterVertically) {
                check()
                channel(Modifier.weight(1f))
                follow(Modifier.widthIn(max = 148.dp))
            }
            if (row.activity != null || row.error != null) Status(row, Modifier.padding(start = 102.dp, top = 12.dp))
        } else {
            check()
            channel(Modifier.weight(1f))
            Status(row, Modifier.padding(start = 12.dp).width(224.dp))
            follow(Modifier)
        }
    }
}

@Composable
private fun GroupNames(groups: RowGroups) = WrapRow(4.dp, Modifier.padding(top = 2.dp), rowGap = 4.dp) {
    val style = Otx.type.caption.copy(lineHeight = 18.sp)
    val fill = Modifier.background(Otx.colors.primary.copy(alpha = 0.16f), Otx.shapes.full).padding(horizontal = 8.dp, vertical = 1.dp)
    for (group in groups.shown) Row(fill, Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
        group.icon?.let { ItemIcon(it, null, Modifier.width(if (it.startsWith("emoji:") || it.startsWith("image:")) 12.dp else 15.dp).requiredSize(14.4.dp)) }
        Text(group.name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = style.userText())
    }
    groups.more?.let { more -> TooltipArea(groups.moreNames) { Text(more, fill, style = style) } }
    val line = Otx.colors.textSecondary
    groups.none?.let { label ->
        // A channel that is left to sort into a group
        Text(
            label,
            Modifier.drawBehind {
                drawRoundRect(line, cornerRadius = CornerRadius(size.height / 2), style = Stroke(1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 3.dp.toPx()))))
            }.padding(horizontal = 8.dp, vertical = 1.dp),
            line, style = style,
        )
    }
}

/** How recent its last upload is, and whether loading it failed. */
@Composable
private fun Status(row: SubscriptionRow, modifier: Modifier) = Column(modifier, Arrangement.spacedBy(2.dp)) {
    val style = Otx.type.supporting.copy(fontSize = 13.sp, lineHeight = 17.sp)
    val overlays = LocalOverlays.current
    if (row.activity != null) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        val color = when (row.activity) {
            "recent" -> Otx.colors.token("activity-recent-color", Color(0xFF2E9E4F))
            "slowing" -> Otx.colors.token("activity-slowing-color", Color(0xFFE0A100))
            "inactive" -> Otx.colors.token("activity-inactive-color", Color(0xFFD0453A))
            else -> Color.Transparent
        }
        val ring = Otx.colors.textTertiary
        Spacer(Modifier.size(10.dp).drawBehind { if (color == Color.Transparent) drawCircle(ring, size.minDimension / 2 - 0.75.dp.toPx(), style = Stroke(1.5.dp.toPx())) else drawCircle(color) })
        TooltipArea(row.lastUploadDate) {
            Text(row.lastUpload.orEmpty(), Modifier.semantics { row.lastUploadDate?.let { contentDescription = "${row.lastUpload}, $it" } }, Otx.colors.textSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis, style = style)
        }
    }
    row.error?.let { error ->
        Row(
            Modifier.then(if (error.details.isEmpty()) Modifier else Modifier.clickable(role = Role.Button) { overlays.prompt(error.text, error.details, listOf(PromptButton(t("Close"), "xmark"))) }),
            Arrangement.spacedBy(6.dp), Alignment.CenterVertically,
        ) {
            FtIcon("triangle-exclamation", null, Modifier.size(16.3.dp, 15.6.dp), Otx.colors.errorText)
            TooltipArea(error.details.ifEmpty { null }) { Text(error.text, color = Otx.colors.errorText, maxLines = 2, overflow = TextOverflow.Ellipsis, style = style) }
        }
    }
}
