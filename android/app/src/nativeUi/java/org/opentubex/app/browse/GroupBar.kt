package org.opentubex.app.browse

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.IconButtonVariant
import org.opentubex.app.design.Otx
import org.opentubex.app.design.tabKeys
import org.opentubex.app.items.GroupActionChip
import org.opentubex.app.items.GroupChip
import org.opentubex.app.items.GroupChips
import org.opentubex.app.items.registryName
import org.opentubex.app.model.GroupTab
import org.opentubex.app.shell.LocalOverlays
import org.opentubex.app.shell.MenuEntry

/** The group that holds what is in no other one. It cannot be edited. */
private const val UNGROUPED = "ungrouped"

/** What the bar can do with groups besides choosing one. */
internal class GroupActions(val onSelect: (String?) -> Unit, val onEdit: (String?) -> Unit, val onPin: (id: String, pinned: Boolean) -> Unit)

/**
 * Chooses the group that a page shows.
 *
 * @param singleLine keeps to one row, as on phones. The groups that do not fit
 *   and the actions are in the menu of its last chip then.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun GroupBar(groups: List<GroupTab>, selected: String?, pinned: List<String>, actions: GroupActions, modifier: Modifier = Modifier, singleLine: Boolean = Otx.window.isLow) {
    val editable = groups.find { it.id == selected }?.takeIf { it.id != null && it.id != UNGROUPED }
    val isPinned = editable?.id in pinned
    val keys = Modifier.selectableGroup().tabKeys(groups.map(GroupTab::id), selected, onSelect = actions.onSelect)
    if (!singleLine) {
        return FlowRow(modifier.fillMaxWidth().then(keys), Arrangement.spacedBy(GroupChips.gap), Arrangement.spacedBy(GroupChips.gap), Alignment.CenterVertically) {
            for (group in groups) GroupChip(group, group.id == selected) { actions.onSelect(group.id) }
            editable?.id?.let { id ->
                FtIconButton(if (isPinned) "thumbtack-slash" else "thumbtack", pinLabel(isPinned), { actions.onPin(id, !isPinned) }, size = 48.dp, iconSize = 21.6.dp, variant = if (isPinned) IconButtonVariant.Accent else IconButtonVariant.Plain, selected = isPinned)
                FtIconButton("pencil", t("Subscription Groups.Edit Group"), { actions.onEdit(id) }, size = 48.dp, iconSize = 21.6.dp)
            }
            GroupActionChip(t("Subscription Groups.New Group"), { actions.onEdit(null) }, isDashed = true) {
                FtIcon("plus", null, Modifier.size(GroupChips.icon))
                Text(t("Subscription Groups.New Group"), maxLines = 1)
            }
        }
    }

    val widths = measureLabels(groups.map(GroupTab::name), GroupChips.textStyle).mapIndexed { index, text ->
        minOf(GroupChips.maxWidth, text + GroupChips.side * 2 + (groups[index].icon?.let { GroupChips.iconWidth(it) + GroupChips.iconGap } ?: 0.dp))
    }
    val overlays = LocalOverlays.current
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val shown = fittingGroups(widths, maxOf(0, groups.indexOfFirst { it.id == selected }), maxWidth, more = 56.dp)
        Row(keys, Arrangement.spacedBy(GroupChips.gap), Alignment.CenterVertically) {
            for (index in shown) GroupChip(groups[index], groups[index].id == selected) { actions.onSelect(groups[index].id) }
            val hidden = groups.filterIndexed { index, _ -> index !in shown }
            val count = if (hidden.isEmpty()) null else t("Channels.More Groups", "count" to hidden.size)
            GroupActionChip(
                listOfNotNull(count, t("Video.More Options")).joinToString(", "),
                {
                    overlays.menu(
                        t("Subscription Groups.Groups"),
                        hidden.map { group ->
                            val image = group.icon?.takeIf { it.startsWith("image:") }?.removePrefix("image:")
                            MenuEntry(group.name, group.icon?.takeIf { image == null }?.let(::registryName), image = image) { actions.onSelect(group.id) }
                        } + listOfNotNull(
                            editable?.let { MenuEntry(t("Subscription Groups.Edit Group"), "pencil", startsGroup = true) { actions.onEdit(it.id) } },
                            editable?.id?.let { id -> MenuEntry(pinLabel(isPinned), if (isPinned) "thumbtack-slash" else "thumbtack") { actions.onPin(id, !isPinned) } },
                            MenuEntry(t("Subscription Groups.New Group"), "plus", startsGroup = editable == null) { actions.onEdit(null) },
                        ),
                    )
                },
            ) {
                if (count == null) FtIcon("ellipsis", null, Modifier.size(GroupChips.icon)) else Text(count, maxLines = 1)
            }
        }
    }
}

private fun pinLabel(isPinned: Boolean) = t(if (isPinned) "User Playlists.Unpin from Navigation" else "User Playlists.Pin to Navigation")

/** The groups that fit in one row beside the chip for the rest. The selected one always is among them. */
internal fun fittingGroups(widths: List<Dp>, selected: Int, space: Dp, more: Dp): List<Int> {
    val rest = space - more
    var used = widths.getOrElse(selected) { 0.dp } + GroupChips.gap
    val shown = arrayListOf<Int>()
    for (index in widths.indices) {
        if (index == selected) continue
        // No gaps in the order: what follows one that does not fit is in the menu too.
        if (used + widths[index] + GroupChips.gap > rest) break
        used += widths[index] + GroupChips.gap
        shown += index
    }
    return (shown + selected).filter { it in widths.indices }.sorted()
}
