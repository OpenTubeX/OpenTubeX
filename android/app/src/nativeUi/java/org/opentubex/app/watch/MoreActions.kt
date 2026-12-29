package org.opentubex.app.watch

import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.scrollsWithBar
import org.opentubex.app.items.showSheet
import org.opentubex.app.shell.MenuEntry
import org.opentubex.app.shell.overlays.ShellOverlays

/** The actions of a toolbar that have no button in it. On phones, their sheet looks like that of the filters of comments, not like a context menu. */
internal fun showMoreActions(isPhone: Boolean, entries: List<MenuEntry>) {
    val title = t("Video.More Options")
    if (!isPhone) return ShellOverlays.menu(title, entries)
    showSheet(title, bottom = 12.dp) { close ->
        Column(Modifier.weight(1f, fill = false).scrollsWithBar().padding(top = 4.dp)) {
            for (entry in entries) MoreAction(entry) {
                close()
                entry.onSelect()
            }
        }
    }
}

@Composable
private fun MoreAction(entry: MenuEntry, onClick: () -> Unit) {
    val colors = Otx.colors
    val interactions = remember { MutableInteractionSource() }
    Row(
        Modifier
            .fillMaxWidth()
            .pressSurface(interactions, PressStyle(Color.Transparent, colors.pressed, colors.pressed, focus = colors.primary, focusContrast = colors.focusContrast))
            .clickable(interactions, null, role = Role.Button, onClick = onClick)
            .semantics { entry.checked?.let { toggleableState = ToggleableState(it) } }
            .heightIn(min = 56.dp)
            .padding(horizontal = 24.dp, vertical = 8.dp),
        Arrangement.spacedBy(16.dp),
        Alignment.CenterVertically,
    ) {
        val glyph = Modifier.requiredSize(iconSizeFor(16.sp))
        Box(Modifier.size(18.dp), Alignment.Center) { entry.icon?.let { FtIcon(it, null, glyph, colors.textSecondary) } }
        Text(entry.label, Modifier.weight(1f), style = Otx.type.plain)
        if (entry.checked == true) Box(Modifier.size(18.dp), Alignment.Center) { FtIcon("check", null, glyph, colors.accent) }
    }
}
