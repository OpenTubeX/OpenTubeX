package org.opentubex.app.browse

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.Chip
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtButtonGroup
import org.opentubex.app.design.FtFilterChips
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtMultiFilterChips
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.items.act
import org.opentubex.app.items.registryName
import org.opentubex.app.items.showSheet
import org.opentubex.app.model.SearchFilters
import org.opentubex.app.shell.overlays.OverlayLayer
import org.opentubex.app.shell.overlays.PromptPlace
import org.opentubex.app.shell.overlays.promptButtonGap
import org.opentubex.app.shell.overlays.promptInset
import org.opentubex.app.shell.rememberSlice

@Serializable
private data class FilterTab(val tab: String)

@Serializable
private data class FilterInput(val tab: String, val name: String, val values: List<String>)

/** The filters of a tab's searches. They apply at once, and results that show follow when the sheet closes. */
internal fun showSearchFilters(tab: String, onClosed: () -> Unit): OverlayLayer =
    showSheet(t("Search Filters.Search Filters"), onClosed, PromptPlace(720.dp, atTop = true)) { close -> Filters(tab, close) }

@Composable
private fun ColumnScope.Filters(tab: String, close: () -> Unit) {
    val filters = rememberSlice<FilterTab, SearchFilters?>("search.filters", FilterTab(tab), null)
    if (filters == null) return FtLoader(modifier = Modifier.align(Alignment.CenterHorizontally).padding(40.dp))
    val scroll = rememberScrollState()
    Column(Modifier.weight(1f, fill = false).ftScrollbar(scroll).verticalScroll(scroll).fillMaxWidth().padding(start = promptInset, top = 16.dp, end = promptInset, bottom = 12.dp), Arrangement.spacedBy(20.dp)) {
        for (group in filters.groups) key(group.name) {
            val chips = group.options.map { Chip(it.value, it.label, it.icon?.let(::registryName)) }
            val choose = { values: List<String> -> act("search.setFilter", FilterInput(tab, group.name, values)) }
            if (group.multiple) FtMultiFilterChips(chips, group.values.toSet(), { choose(chips.map(Chip<String>::value).filter(it::contains)) }, title = group.title)
            else FtFilterChips(chips, group.values.firstOrNull(), { choose(listOfNotNull(it)) }, title = group.title)
        }
    }
    FtButtonGroup(Modifier.fillMaxWidth().padding(start = promptInset, top = promptButtonGap, end = promptInset)) {
        FtButton(t("Search Filters.Clear Filters"), { act("search.clearFilters", FilterTab(tab)) }, icon = "arrow-rotate-left", enabled = filters.canClear)
        FtButton(t("Close"), close, icon = "xmark", variant = ButtonVariant.Outlined)
    }
}
