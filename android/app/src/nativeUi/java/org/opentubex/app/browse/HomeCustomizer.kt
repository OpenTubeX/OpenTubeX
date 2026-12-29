package org.opentubex.app.browse

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtSwitch
import org.opentubex.app.design.Otx
import org.opentubex.app.design.lineWidth
import org.opentubex.app.items.Effects
import org.opentubex.app.model.HomeSectionOption
import org.opentubex.app.settings.rememberMoveAnnouncer
import sh.calvin.reorderable.ReorderableColumn

@Serializable
private data class SectionMove(val page: String, val id: String, val order: List<String>)

/** Shows, hides and arranges the sections of Home. */
@Composable
internal fun HomeCustomizer(sections: List<HomeSectionOption>, page: String, actions: HomeActions) = Column(Modifier.padding(top = 12.dp)) {
    Spacer(Modifier.fillMaxWidth().height(lineWidth(1.dp)).background(Otx.colors.token("side-nav-hover-color", Otx.colors.divider)))
    Text(t("Home Page.Customize description"), Modifier.fillMaxWidth().padding(top = 20.dp, bottom = 16.dp), style = Otx.type.plain)
    // A moved section stays where it was put until the core has saved it.
    var order by remember(sections) { mutableStateOf(sections) }
    val announce = rememberMoveAnnouncer()
    fun move(from: Int, to: Int) {
        val moved = order[from]
        order = order.toMutableList().apply { add(to, removeAt(from)) }
        announce(moved.label, to, order.size)
        Core.launch("home.moveSection", SectionMove(page, moved.id, order.map(HomeSectionOption::id))) { error ->
            order = sections
            Effects.report(error)
        }
    }
    ReorderableColumn(order, ::move, Modifier.widthIn(max = 720.dp), Arrangement.spacedBy(2.dp)) { index, section, isDragging ->
        key(section.id) {
            ReorderableItem {
                val outer = 20.dp * Otx.shapes.roundness
                val inner = 4.dp * Otx.shapes.roundness
                val top = if (index == 0 || isDragging) outer else inner
                val bottom = if (index == order.lastIndex || isDragging) outer else inner
                val shape = RoundedCornerShape(top, top, bottom, bottom)
                Row(
                    Modifier.fillMaxWidth().then(if (isDragging) Modifier.shadow(6.dp, shape) else Modifier).background(Otx.colors.cardInset, shape).heightIn(min = 56.dp).padding(end = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    // Screen readers use the buttons instead.
                    Box(Modifier.width(44.dp).height(56.dp).draggableHandle().clearAndSetSemantics {}, Alignment.Center) { FtIcon("grip", null, Modifier.size(19.2.dp), Otx.colors.textSecondary) }
                    FtSwitch(section.label, section.visible, { actions.setSection(section.id, visible = it) }, Modifier.weight(1f))
                    FtIconButton("arrow-up", t("Home Page.Move section up", "section" to section.label), { move(index, index - 1) }, Modifier.width(44.dp), enabled = index > 0)
                    FtIconButton("arrow-down", t("Home Page.Move section down", "section" to section.label), { move(index, index + 1) }, Modifier.width(44.dp), enabled = index < order.lastIndex)
                }
            }
        }
    }
}
