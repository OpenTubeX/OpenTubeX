package org.opentubex.app.items.sheets

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.text.BreakIterator
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonSize
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.CHECKBOX_START
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtButtonGroup
import org.opentubex.app.design.FtCheckbox
import org.opentubex.app.design.FtHelp
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.FtSwitch
import org.opentubex.app.design.FtTextField
import org.opentubex.app.design.LoaderSize
import org.opentubex.app.design.Otx
import org.opentubex.app.design.OtxMotion
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.Tone
import org.opentubex.app.design.focusRing
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.outlineBounds
import org.opentubex.app.design.pressSurface
import org.opentubex.app.items.Effects
import org.opentubex.app.items.ItemIcon
import org.opentubex.app.items.cards.BUBBLE_SIZE
import org.opentubex.app.items.cards.ChannelBubble
import org.opentubex.app.items.showSheet
import org.opentubex.app.library.EmojiParts
import org.opentubex.app.model.GroupEditor
import org.opentubex.app.model.GroupMember
import org.opentubex.app.model.SaveGroup
import org.opentubex.app.shell.PromptButton
import org.opentubex.app.shell.overlays.PromptPlace
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.overlays.promptButtonGap
import org.opentubex.app.shell.overlays.promptInset

/** What the editor of a group is for. [kind] is `subscription` or `playlist`, and a new group has no [id]. */
@Serializable
internal data class GroupInput(val kind: String, val id: String? = null, val memberIds: List<String> = emptyList())

@Serializable
private data class GroupId(val kind: String, val id: String)

/** Names a group of channels or playlists, and chooses what is in it. */
internal fun showGroupEditor(input: GroupInput, onClosed: () -> Unit = {}) {
    val title = when {
        input.id == null -> t("Subscription Groups.New Group")
        else -> t("Subscription Groups.Edit Group")
    }
    showSheet(title, onClosed, PromptPlace(1200.dp, hasSmallTitle = true)) { close ->
        val group by produceState<GroupEditor?>(null) {
            value = try {
                Core.call<GroupInput, GroupEditor>("groups.edit", input)
            } catch (error: CoreException) {
                Effects.report(error)
                null
            }
            if (value == null) close()
        }
        val shown = group ?: return@showSheet Box(Modifier.fillMaxWidth().padding(24.dp), Alignment.Center) { FtLoader(LoaderSize.Compact) }
        // A group that starts with channels is made for those, not for the list that it would be selected in.
        Editor(input.kind, shown, selects = input.kind != "subscription" || input.memberIds.isEmpty(), close)
    }
}

@Composable
private fun ColumnScope.Editor(kind: String, group: GroupEditor, selects: Boolean, close: () -> Unit) {
    val isChannels = kind == "subscription"
    val initial = remember { group.items.filter(GroupMember::included).mapTo(HashSet(), GroupMember::id) }
    var name by remember { mutableStateOf(group.name) }
    var icon by remember { mutableStateOf(group.icon) }
    var showsInAll by remember { mutableStateOf(group.showInAll) }
    var query by remember { mutableStateOf("") }
    var members by remember { mutableStateOf<Set<String>>(initial) }
    var isSaving by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val shown = remember(query, group.items) {
        val wanted = query.trim()
        if (wanted.isEmpty()) group.items else group.items.filter { (it.searchText ?: it.name).contains(wanted, ignoreCase = true) }
    }
    fun save() {
        if (name.isBlank() || isSaving) return
        isSaving = true
        // A new group has none of the members yet that the editor started with.
        val before = if (group.id == null) emptySet() else initial
        scope.launch {
            val saved = try {
                Core.call<SaveGroup, String?>(
                    "groups.save",
                    SaveGroup(kind, group.id, name.trim(), icon, showsInAll.takeIf { isChannels }, addedIds = (members - before).toList(), removedIds = (before - members).toList(), select = selects),
                )
            } catch (error: CoreException) {
                Effects.report(error)
                null
            }
            isSaving = false
            if (saved != null) close()
        }
    }

    fun toggle(member: GroupMember) {
        members = if (member.id in members) members - member.id else members + member.id
    }
    val list = rememberLazyListState()
    var columns by remember { mutableIntStateOf(0) }
    val density = LocalDensity.current
    val inset = promptInset
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    val nameField = @Composable { modifier: Modifier ->
        FtTextField(
            name, { name = it }, t("Subscription Groups.Group Name"), modifier.outlineBounds(),
            placeholder = t("Form Inputs.Example", "example" to t("Tab Organizer.Icon Labels.Music")), maxLength = 255, readOnly = isSaving, onSubmit = ::save, focusRequester = focus,
        )
    }
    val searchField = @Composable { modifier: Modifier ->
        if (group.items.size > 1) FtTextField(
            query, { query = it }, t(if (isChannels) "Channels.Search bar placeholder" else "User Playlists.Search bar placeholder"), modifier.outlineBounds(),
            placeholder = t("Form Inputs.Search Text Hint"), icon = "magnifying-glass", clearable = true, maxLength = 255,
        )
    }
    val isLow = Otx.window.isLowLandscape
    val isCompact = Otx.window.isNarrow || isLow
    val size = if (isCompact) ButtonSize.Snug else ButtonSize.Small
    val gap = if (isCompact) 6.dp else 8.dp
    val selection = @Composable { modifier: Modifier ->
        FlowRow(modifier, Arrangement.spacedBy(if (isCompact) 8.dp else 12.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
            Text(t("Profile.{number} selected", "number" to members.size), style = Otx.type.plain)
            // With a search, these change only what it found.
            if (shown.size > 1) FtButtonGroup(gap = gap, margin = 0.dp) {
                FtButton(t("Profile.Select All"), { members = members + shown.map(GroupMember::id) }, icon = "check", size = size, enabled = shown.any { it.id !in members })
                FtButton(t("Profile.Select None"), { members = members - shown.mapTo(HashSet(), GroupMember::id) }, icon = "xmark", size = size, enabled = shown.any { it.id in members })
            }
        }
    }
    // A phone on its side has them in one row while they fit, which leaves the list most of the height.
    // One layout for both, so that a rotation keeps the focus and the keyboard.
    FlowRow(
        Modifier.fillMaxWidth().padding(start = inset, end = inset, bottom = if (isLow) 8.dp else 4.dp),
        Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(if (isLow) 8.dp else 0.dp), Alignment.CenterVertically,
    ) {
        val field = Modifier.widthIn(min = LEAST_FIELD).weight(1f)
        nameField(if (isLow) field else Modifier.fillMaxWidth().padding(bottom = 12.dp))
        searchField(if (isLow) field else Modifier.fillMaxWidth().padding(bottom = 8.dp))
        selection(if (isLow) Modifier else Modifier.fillMaxWidth())
    }
    val rowWidth = if (isChannels) Dp.Unspecified else rememberRowWidth(group.items)
    LazyColumn(
        Modifier.weight(1f, fill = false).ftScrollbar(list).onSizeChanged { columns = with(density) { ((it.width.toDp() - inset * 2) / BUBBLE_SIZE).toInt().coerceAtLeast(1) } }, list, PaddingValues(start = inset, top = 12.dp, end = inset),
    ) {
        item("fields") {
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                if (isChannels) FtSwitch(
                    t("Subscription Groups.Show Channels in All"), showsInAll, { showsInAll = it }, Modifier.padding(bottom = 4.dp),
                    after = { FtHelp(t("Subscription Groups.Show Channels in All Description")) },
                )
                IconPicker(group, icon) { icon = it }
                if (group.items.isEmpty()) FtStatusMessage(
                    if (isChannels) t("Channels.Empty") else t("User Playlists.You have no playlists. Click on the create new playlist button to create a new one."),
                    icon = if (isChannels) "users" else "list", compact = true,
                )
            }
        }
        if (!isChannels) items(shown, GroupMember::id) { member ->
            Box(Modifier.fillMaxWidth(), Alignment.Center) { FtCheckbox(member.name, member.id in members, { toggle(member) }, Modifier.widthIn(max = rowWidth)) }
        }
        else if (columns > 0) items(shown.chunked(columns), { row -> row.first().id }) { row ->
            Row(Modifier.fillMaxWidth(), Arrangement.SpaceEvenly) {
                for (member in row) ChannelBubble(
                    member.name, member.thumbnail, { toggle(member) }, selected = member.id in members, detail = member.handle ?: member.platformName,
                    fallbackIcon = member.placeholderIcon ?: "circle-user", platformName = member.platformName, platformIcon = member.platformIcon,
                )
            }
        }
    }
    FtButtonGroup(Modifier.fillMaxWidth().padding(start = inset, top = promptButtonGap, end = inset), gap = gap, margin = 0.dp) {
        val id = group.id
        if (id != null) FtButton(t("Subscription Groups.Delete Group"), { askToDelete(kind, id, group.name, close) }, icon = "trash", tone = Tone.Destructive, size = size)
        FtButton(
            if (id == null) t("Subscription Groups.Create") else t("Subscription Groups.Save"), ::save, icon = if (id == null) "plus" else "floppy-disk",
            tone = Tone.Primary, size = size, enabled = name.isNotBlank() && !isSaving,
        )
        FtButton(t("Cancel"), close, icon = "xmark", variant = ButtonVariant.Outlined, size = size)
    }
}

private fun askToDelete(kind: String, id: String, name: String, close: () -> Unit) = ShellOverlays.prompt(
    title = t("Subscription Groups.Delete Group"),
    message = t(if (kind == "subscription") "Subscription Groups.Delete Prompt" else "User Playlists.Playlist Groups.Delete Prompt", "groupName" to name),
    buttons = listOf(
        PromptButton(t("Yes, Delete"), "trash", destructive = true) {
            close()
            Effects.call("groups.delete", GroupId(kind, id))
        },
        PromptButton(t("Cancel"), "xmark"),
    ),
)

/** What the row with the longest name takes, so that the column of all rows is in the middle, and their boxes below each other. */
@Composable
private fun rememberRowWidth(members: List<GroupMember>): Dp {
    val measurer = rememberTextMeasurer()
    val style = Otx.type.body
    val density = LocalDensity.current
    return remember(members, style, density) {
        val longest = members.sortedByDescending { it.name.length }.take(LONGEST_NAMES)
        with(density) { (longest.maxOfOrNull { measurer.measure(it.name, style, maxLines = 1).size.width } ?: 0).toDp() } + CHECKBOX_START + 1.dp
    }
}

/** The names of most letters, one of which is also the widest. */
private const val LONGEST_NAMES = 20
private val LEAST_FIELD = 160.dp

/** Closed at first, as most groups need no icon. */
@Composable
private fun IconPicker(group: GroupEditor, icon: String?, onPick: (String?) -> Unit) {
    var isOpen by remember { mutableStateOf(false) }
    val interactions = remember { MutableInteractionSource() }
    val turn = animateFloatAsState(if (isOpen) 180f else 0f, OtxMotion.fastSpatial())
    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier
                .fillMaxWidth()
                .focusRing(interactions)
                .clickable(interactions, indication = null, role = Role.Button) { isOpen = !isOpen }
                .semantics { if (isOpen) collapse { isOpen = false; true } else expand { isOpen = true; true } }
                .heightIn(min = 40.dp),
            Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
            Alignment.CenterVertically,
        ) {
            val color = Otx.colors.textSecondary
            ItemIcon(icon ?: "ban", null, Modifier.size(17.3.dp), color)
            Text(t("Subscription Groups.Group Icon"), color = color, style = Otx.type.plainSmall.copy(fontSize = 14.4.sp, lineHeight = 18.7.sp, fontWeight = FontWeight.Medium))
            FtIcon("angle-down", null, Modifier.size(17.3.dp).graphicsLayer { rotationZ = turn.value }, color)
        }
        if (isOpen) {
            FlowRow(Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 8.dp), Arrangement.spacedBy(4.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(4.dp)) {
                for (option in listOf<String?>(null) + group.icons) IconOption(option ?: "ban", option?.let { group.iconLabels[it] ?: it } ?: t("Subscription Groups.No Icon"), icon == option) { onPick(option) }
            }
            val emoji = icon?.takeIf { it.startsWith("emoji:") }?.removePrefix("emoji:").orEmpty()
            Row(Modifier.align(Alignment.CenterHorizontally), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                EmojiParts(emoji, t("User Playlists.Custom Emoji"), { onPick(it?.let { typed -> "emoji:$typed" }) })
            }
        }
        Spacer(Modifier.fillMaxWidth().padding(top = if (isOpen) 8.dp else 2.dp, bottom = 8.dp).height(lineWidth(1.dp)).background(Otx.colors.divider))
    }
}

/** The last character that was typed, as an emoji can take several code points. Letters and digits are none, except on a keycap. */
internal fun lastEmoji(text: String): String? {
    if (text.isBlank()) return null
    val characters = BreakIterator.getCharacterInstance().apply { setText(text) }
    val end = characters.last()
    val last = text.substring(characters.previous(), end)
    return last.takeIf { '\u20E3' in it || it.codePoints().noneMatch { point -> Character.isLetterOrDigit(point) && point < 0x2000 } }
}

@Composable
private fun IconOption(icon: String, label: String, isSelected: Boolean, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val rest = if (isSelected) colors.selected else androidx.compose.ui.graphics.Color.Transparent
    Box(
        Modifier
            .size(48.dp)
            .pressSurface(interactions, PressStyle(rest, colors.pressed, colors.pressed, 8.dp * roundness, border = if (isSelected) colors.primary else androidx.compose.ui.graphics.Color.Transparent, borderWidth = 2.dp, focus = colors.primary, focusContrast = colors.focusContrast), isSelected)
            .clickable(interactions, indication = null, role = Role.RadioButton, onClick = onClick)
            .semantics { contentDescription = label; selected = isSelected },
        Alignment.Center,
    ) { FtIcon(icon, null, Modifier.size(24.dp), if (isSelected) colors.onSelected else colors.text) }
}
