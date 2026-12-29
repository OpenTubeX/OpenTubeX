package org.opentubex.app.browse

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.t
import org.opentubex.app.design.FtChoiceTiles
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtSwitch
import org.opentubex.app.design.Otx
import org.opentubex.app.design.Tab
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.scrollsWithBar
import org.opentubex.app.items.RecommendationDescription
import org.opentubex.app.items.RecommendationHeading
import org.opentubex.app.items.RecommendationSavedChoice
import org.opentubex.app.items.act
import org.opentubex.app.items.showSheet
import org.opentubex.app.items.sheets.SheetRow
import org.opentubex.app.model.HomeSectionOption
import org.opentubex.app.model.PageInput
import org.opentubex.app.model.RecommendationOptions

/** Opens the options of a feed, which follow the feed while they are open. */
@Composable
internal fun RecommendationOptionsButton(title: String, content: @Composable (close: () -> Unit) -> Unit) {
    // The sheet outlives this composition's parameters, so it reads them from here.
    val shown by rememberUpdatedState(content)
    FtIconButton("ellipsis-vertical", t("Display Label", "label" to title, "value" to t("Video.More Options")), {
        showSheet(title) { close -> Column(Modifier.weight(1f, fill = false).scrollsWithBar().padding(start = 24.dp, top = 4.dp, end = 24.dp)) { shown(close) } }
    })
}

/** How the app's own recommendations choose videos. */
@Composable
internal fun RecommendationOptions(options: RecommendationOptions, section: HomeSectionOption?, actions: HomeActions) {
    val levels = listOf(
        Triple(0.0, "Home Page.Familiar", "house"),
        Triple(0.2, "Home Page.Balanced", "right-left"),
        Triple(0.5, "Home Page.Explore", "globe"),
    )
    fun set(option: String, value: Boolean) = act("home.setRecommendations", RecommendationChoice(actions.page, option, value))
    RecommendationHeading(t("Home Page.Discovery"))
    FtChoiceTiles(levels.map { (value, label, icon) -> Tab(value, t(label), icon) }, options.exploration, { act("home.setRecommendations", RecommendationChoice(actions.page, "exploration", it)) })
    Box(Modifier.padding(top = 12.dp)) {
        // Takes the room of the longest one, so that choosing does not move what follows.
        for ((value, label) in levels) {
            val isShown = value == options.exploration
            RecommendationDescription(t("$label description"), if (isShown) Modifier else Modifier.alpha(0f).clearAndSetSemantics {})
        }
    }
    RecommendationSavedChoice(
        options.hideSaved, { act("home.setRecommendations", RecommendationChoice(actions.page, "hideSaved", it)) },
        Modifier.padding(top = 8.dp), t("Home Page.Hide saved videos description"),
    )
    Column(Modifier.padding(top = 12.dp), Arrangement.spacedBy(8.dp)) {
        ShowInFull("recommendations", section, actions)
        OptionSwitch("Home Page.Hide music", t("Home Page.Hide music in recommendations description"), "music", options.hideMusic) { set("hideMusic", it) }
        OptionSwitch("Home Page.Hide subscribed channels", t("Home Page.Hide subscribed channels description"), "subscriptions", options.hideSubscribed) { set("hideSubscribed", it) }
    }
    HorizontalDivider(Modifier.padding(top = 16.dp, bottom = 12.dp), thickness = lineWidth(), color = Otx.colors.border.copy(alpha = Otx.colors.border.alpha * 0.45f))
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        ActionRow("arrow-rotate-left", t("Home Page.Reset recommendations")) { act("home.resetRecommendations", PageInput(actions.page)) }
        ActionRow("power-off", t("Home Page.Turn off recommendations")) { set("enabled", false) }
    }
}

/** What the recommendations of the YouTube account leave out. */
@Composable
internal fun YouTubeRecommendationOptions(options: RecommendationOptions, section: HomeSectionOption?, actions: HomeActions) {
    fun set(option: String, value: Boolean) = act("home.setYouTube", RecommendationChoice(actions.page, option, value))
    Column(Modifier.padding(vertical = 4.dp), Arrangement.spacedBy(8.dp)) {
        ShowInFull("youtubeRecommendations", section, actions)
        OptionSwitch("Home Page.Hide music", t("Home Page.Hide music description"), "music", options.hideMusic) { set("hideMusic", it) }
        OptionSwitch("Home Page.Hide subscribed channels", t("Home Page.Hide subscribed channels description"), "subscriptions", options.hideSubscribed) { set("hideSubscribed", it) }
    }
}

@Composable
private fun ShowInFull(id: String, section: HomeSectionOption?, actions: HomeActions) = OptionSwitch(
    "Home Page.Show in full on the overview",
    t(if (section?.fullLocked == true) "Home Page.Show in full on the overview only section description" else "Home Page.Show in full on the overview description"),
    "border-all", section?.full == true, enabled = section?.fullLocked != true,
) { actions.setSection(id, full = it) }

@Composable
private fun OptionSwitch(label: String, description: String, icon: String, isOn: Boolean, enabled: Boolean = true, onChange: (Boolean) -> Unit) =
    FtSwitch(t(label), isOn, onChange, Modifier.fillMaxWidth(), description, icon, enabled, trailing = true)

@Composable
private fun ActionRow(icon: String, label: String, onClick: () -> Unit) = SheetRow(onClick) {
    FtIcon(icon, null, Modifier.size(19.2.dp), Otx.colors.textSecondary)
    Text(label, Modifier.weight(1f), style = Otx.type.body)
}
