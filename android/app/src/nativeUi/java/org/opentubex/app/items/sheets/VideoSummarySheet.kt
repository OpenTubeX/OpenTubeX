package org.opentubex.app.items.sheets

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonSize
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtStatusMessage
import org.opentubex.app.design.LoaderSize
import org.opentubex.app.design.Otx
import org.opentubex.app.design.SelectionContainer
import org.opentubex.app.design.scrollsWithBar
import org.opentubex.app.design.userText
import org.opentubex.app.items.ErrorMessage
import org.opentubex.app.items.showSheet
import org.opentubex.app.shell.overlays.PromptPlace
import org.opentubex.app.shell.overlays.promptButtonGap
import org.opentubex.app.shell.overlays.promptInset

@Serializable
internal data class SummaryInput(val videoId: String, val title: String = "")

private sealed interface Summary {
    data object Loading : Summary
    data object Failed : Summary
    class Loaded(val paragraphs: List<String>) : Summary
}

/** What YouTube's AI says that a video is about. */
internal fun showVideoSummary(input: SummaryInput, onClosed: () -> Unit) {
    showSheet(null, onClosed, PromptPlace(560.dp, fillsPhones = false)) { close -> VideoSummary(input, close) }
}

@Composable
private fun ColumnScope.VideoSummary(input: SummaryInput, close: () -> Unit) {
    var attempt by remember { mutableIntStateOf(0) }
    val summary by produceState<Summary>(Summary.Loading, attempt) {
        value = Summary.Loading
        value = try {
            Summary.Loaded(Core.call<SummaryInput, List<String>?>("item.summary", input).orEmpty())
        } catch (error: CoreException) {
            Summary.Failed
        }
    }
    val inset = Modifier.fillMaxWidth().padding(horizontal = promptInset)
    Text(t("Video.AI-generated video summary"), inset.padding(top = 20.dp).semantics { heading() }, style = Otx.type.dialogTitle)
    if (input.title.isNotEmpty()) Text(input.title, inset.padding(top = 4.dp), Otx.colors.textSecondary, style = Otx.type.plain.userText())
    Column(Modifier.weight(1f, fill = false).scrollsWithBar().then(inset).padding(top = 12.dp), Arrangement.spacedBy(12.dp)) {
        when (val shown = summary) {
            Summary.Loading -> Box(Modifier.fillMaxWidth().padding(24.dp), Alignment.Center) { FtLoader(LoaderSize.Compact, label = t("Search Filters.Fetching results. Please wait")) }
            Summary.Failed -> ErrorMessage(t("Video.Failed to load AI summary"), { attempt++ }, compact = true)
            is Summary.Loaded ->
                if (shown.paragraphs.isEmpty()) {
                    FtStatusMessage(t("Video.No AI summary"), icon = "file-lines", compact = true)
                } else {
                    SelectionContainer {
                        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { for (paragraph in shown.paragraphs) Text(paragraph, style = Otx.type.body.userText()) }
                    }
                    Text(t("Video.Quality and accuracy may vary"), color = Otx.colors.textSecondary, style = Otx.type.plainSmall)
                }
        }
    }
    FtButton(t("Close"), close, inset.padding(top = promptButtonGap), "xmark", ButtonVariant.Outlined, size = ButtonSize.Medium)
}
