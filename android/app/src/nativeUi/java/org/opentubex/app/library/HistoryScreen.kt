package org.opentubex.app.library

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonPrimitive
import org.opentubex.app.core.t
import org.opentubex.app.design.BesideField
import org.opentubex.app.design.ButtonSize
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtSelect
import org.opentubex.app.design.FtSwitch
import org.opentubex.app.design.FtTextField
import org.opentubex.app.design.Otx
import org.opentubex.app.design.SelectOption
import org.opentubex.app.design.Tone
import org.opentubex.app.items.Effects
import org.opentubex.app.items.EmptyMessage
import org.opentubex.app.items.ItemGrid
import org.opentubex.app.items.ItemPage
import org.opentubex.app.items.OwnSearch
import org.opentubex.app.items.PageCard
import org.opentubex.app.items.act
import org.opentubex.app.items.coreId
import org.opentubex.app.items.rememberItemList
import org.opentubex.app.items.rememberItemScroll
import org.opentubex.app.items.rememberPageSlice
import org.opentubex.app.model.Effect
import org.opentubex.app.model.HistoryFilter
import org.opentubex.app.model.HistoryPage
import org.opentubex.app.model.RepairPreview
import org.opentubex.app.settings.FormDialog
import org.opentubex.app.shell.LocalOverlays
import org.opentubex.app.shell.NoInput
import org.opentubex.app.shell.PromptButton
import org.opentubex.app.shell.pages.PageState

@Serializable
private data class HistoryInput(val page: String, val query: String? = null, val fromDate: String? = null, val toDate: String? = null, val channel: String? = null, val incognito: Boolean = false)

@Serializable
internal data class OrderInput(val value: String)

/** Everything that was watched, with a search and filters. */
@Composable
internal fun HistoryScreen(page: PageState) {
    val id = page.coreId()
    val query = page.route.query
    val input = HistoryInput(id, query["searchQueryText"], query["fromDate"], query["toDate"], query["channel"], page.isIncognito)
    val state = rememberPageSlice<HistoryInput, HistoryPage>("history.page", input, key = id)
    val list = rememberItemList(state?.list)
    var showsFilters by rememberSaveable { mutableStateOf(false) }
    var cleansUp by rememberSaveable { mutableStateOf(false) }
    var repairs by rememberSaveable { mutableStateOf(false) }
    fun set(change: HistoryFilter) = act("history.set", change)

    val scroll = rememberItemScroll()
    OwnSearch(scroll, isOffered = (state?.total ?: 0) > 1)
    PageCard {
        ItemGrid(page = ItemPage.History, scroll = scroll) {
            item("header") {
                LibraryHeader(
                    "clock-rotate-left", t("History.History"),
                    search = if ((state?.total ?: 0) > 1 || !state?.query.isNullOrEmpty()) LibrarySearch(
                        t("History.Search bar placeholder"), state?.query.orEmpty(), { set(HistoryFilter(id, query = it)) },
                    ) { FtSwitch(t("History.Case Sensitive Search"), state?.caseSensitive == true, { set(HistoryFilter(id, caseSensitive = it)) }) } else null,
                    sort = state?.sort?.takeIf { state.total > 1 },
                    onSort = { act("history.sortBy", OrderInput(it)) },
                    controls = {
                        if ((state?.total ?: 0) > 0) HeaderButton("filter", t("Search Filters.Search Filters"), selected = showsFilters || state?.hasFilters == true) { showsFilters = !showsFilters }
                    },
                    actions = if (state == null || (state.total == 0 && state.repair?.running != true)) null else ({
                        HistoryActions(state, isWide = Otx.window.pageWidth > WIDE_HEADER, { cleansUp = true }, { repairs = true })
                    }),
                )
            }
            state?.repair?.let { repair -> item("repair") { RepairCard("history", repair, Modifier.padding(top = 16.dp)) } }
            if (state != null && showsFilters && state.total > 0) item("filters") { HistoryFilters(state, ::set, id) }
            item("gap") { Spacer(Modifier.height(20.dp * Otx.density)) }
            if (state?.searching == true) item("searching") { Box(Modifier.fillMaxWidth().padding(vertical = 40.dp), Alignment.Center) { FtLoader(label = t("History.Search bar placeholder")) } }
            else list(list, isLoading = state == null || state.loading, moreLabel = t("Subscriptions.Load More Videos")) {
                state?.empty?.let { empty ->
                    EmptyMessage(empty) { action ->
                        when (action) {
                            "import" -> FtButton(t("Settings.Data Settings.Import History"), { Effects.run(Effect.Settings("data")) }, icon = "import")
                            "turnOn" -> FtButton(t("History.Turn On History"), { act("history.turnOn", NoInput()) }, icon = "power-off")
                        }
                    }
                }
            }
        }
    }
    if (cleansUp) CleanUpDialog { cleansUp = false }
    if (repairs) {
        val preview by produceState<RepairPreview?>(null) { value = ask("history.repairPreview", NoInput()) }
        RepairDialog(t("History.Repair"), t("History.Repair Description"), preview, null, { repairs = false }, notice = t("History.Repair Notice"))
    }
}

/** They share the width on phones, where the last one shows only its icon if its label does not fit. */
@Composable
private fun RowScope.HistoryActions(state: HistoryPage, isWide: Boolean, onCleanUp: () -> Unit, onRepair: () -> Unit) {
    val overlays = LocalOverlays.current
    fun askToMark() = overlays.prompt(
        t("History.Mark All As Watched"), t("History.Mark All As Watched Confirmation"),
        listOf(PromptButton(t("History.Mark All As Watched"), "eye", primary = true) { act("history.markAllWatched", NoInput()) }, PromptButton(t("Cancel"), "xmark")),
    )
    if (isWide) {
        FtButton(t("Delete"), onCleanUp, icon = "trash", tone = Tone.Destructive)
        FtButton(t("History.Repair"), onRepair, icon = "wrench", enabled = !state.repairBusy)
        FtButton(t("History.Mark All As Watched"), ::askToMark, icon = "eye", tone = Tone.Primary, enabled = state.hasUnwatched)
        return
    }
    val width = Otx.window.pageWidth
    FillingButtons(
        listOf(
            FillingButton("trash", t("Delete"), tone = Tone.Destructive, onClick = onCleanUp),
            FillingButton("wrench", t("History.Repair Compact"), t("History.Repair"), isEnabled = !state.repairBusy, onClick = onRepair),
            FillingButton("eye", t("History.Mark All Watched Compact").takeIf { width > 374.dp }, t("History.Mark All As Watched"), tone = Tone.Primary, isEnabled = state.hasUnwatched, onClick = ::askToMark),
        ),
        Modifier.weight(1f), size = if (width > 480.dp) ButtonSize.ExtraSmall else ButtonSize.Tight,
    )
}

/** Date and channel limits, which stay while the panel is closed. */
@Composable
private fun HistoryFilters(state: HistoryPage, set: (HistoryFilter) -> Unit, id: String) = Inset(Modifier.padding(top = 20.dp), radius = 20.dp, padding = 20.dp) {
    val from = @Composable { modifier: Modifier ->
        DateField(t("History.From Date"), state.fromDate, { set(HistoryFilter(id, fromDate = it)) }, modifier, emptyLabel = t("History.Any Date"), max = state.toDate, isError = state.dateError != null)
    }
    val to = @Composable { modifier: Modifier ->
        DateField(t("History.To Date"), state.toDate, { set(HistoryFilter(id, toDate = it)) }, modifier, emptyLabel = t("History.Any Date"), min = state.fromDate, isError = state.dateError != null)
    }
    val channel = @Composable { modifier: Modifier ->
        val all = SelectOption("", t("History.All Channels"))
        FtSelect(
            t("History.Channel Filter"), listOf(all) + state.channels.map { SelectOption(it.value, it.label) }, state.channel, { set(HistoryFilter(id, channel = it)) }, modifier.fillMaxWidth(),
            icon = "circle-user", searchable = true, loading = state.channels.isEmpty(), onOpen = { set(HistoryFilter(id, wantsChannels = true)) },
        )
    }
    val clear = @Composable { modifier: Modifier ->
        FtButton(t("History.Clear Filters"), { set(HistoryFilter(id, fromDate = "", toDate = "", channel = "")) }, modifier, icon = "xmark", enabled = state.hasFilters)
    }
    val fields = Modifier.fillMaxWidth()
    val gap = Arrangement.spacedBy(20.dp)
    BoxWithConstraints {
        val columns = if (maxWidth > 860.dp) 4 else if (maxWidth > 330.dp) 2 else 1
        // The fields bring the room for their labels.
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            when (columns) {
                4 -> Row(fields, gap) {
                    from(Modifier.weight(1f))
                    to(Modifier.weight(1f))
                    channel(Modifier.weight(2f))
                    BesideField { clear(Modifier) }
                }
                2 -> {
                    Row(fields, gap) {
                        from(Modifier.weight(1f))
                        to(Modifier.weight(1f))
                    }
                    Row(fields, gap) {
                        channel(Modifier.weight(1f))
                        BesideField(Modifier.weight(1f)) { clear(fields) }
                    }
                }
                else -> {
                    from(fields)
                    to(fields)
                    channel(fields)
                    clear(fields.padding(top = 10.dp))
                }
            }
            state.dateError?.let { Text(it, Modifier.semantics { liveRegion = LiveRegionMode.Assertive }, style = Otx.type.body) }
        }
    }
}

/** [days] is a number, or `all`. */
@Serializable
private data class CleanUpInput(val days: JsonPrimitive)

private val PERIODS = listOf("1" to "1 Day", "7" to "1 Week", "30" to "1 Month", "90" to "3 Months", "365" to "1 Year", "all" to "All Time", "custom" to "Custom")

/** Deletes entries by their age. */
@Composable
private fun CleanUpDialog(onClosed: () -> Unit) {
    var period by rememberSaveable { mutableStateOf("30") }
    var custom by rememberSaveable { mutableStateOf("") }
    val days = when (period) {
        "all" -> JsonPrimitive("all")
        "custom" -> custom.toIntOrNull()?.takeIf { it >= 1 }?.let(::JsonPrimitive)
        else -> JsonPrimitive(period.toInt())
    }
    FormDialog(t("Delete"), onClosed, maxWidth = 460.dp, spreadsButtons = true, buttons = { close ->
        FtButton(t("Delete"), {
            close()
            days?.let { act("history.cleanUp", CleanUpInput(it)) }
        }, icon = "trash", tone = Tone.Destructive, enabled = days != null)
        FtButton(t("Cancel"), close, icon = "xmark", variant = ButtonVariant.Outlined)
    }) {
        Text(t("History.Select History Age"), style = Otx.type.plain)
        FtSelect(t("History.Delete Entries Older Than"), PERIODS.map { SelectOption(it.first, t("History.${it.second}")) }, period, { period = it }, Modifier.fillMaxWidth().padding(top = 3.dp), icon = "calendar-days")
        if (period == "custom") FtTextField(
            custom, { text -> custom = text.filter(Char::isDigit) }, t("History.Number of Days"), Modifier.fillMaxWidth(), icon = "calendar-days", placeholder = "30", maxLength = 6,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        )
        Text(t("History.History Cleanup Warning"), Modifier.padding(bottom = 4.dp), Otx.colors.textTertiary, style = Otx.type.plainSmall.copy(fontSize = 14.4.sp, lineHeight = 18.7.sp))
    }
}
