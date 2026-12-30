package org.opentubex.app.platforms.media

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.put
import org.opentubex.app.core.t
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.LoaderSize
import org.opentubex.app.design.Otx
import org.opentubex.app.design.cardBackground
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.userText

/** Takes the player's place while yt-dlp looks for the streams, or a file of this device opens. */
@Composable
internal fun LoadingBox(origin: String?, isLocalFile: Boolean, modifier: Modifier = Modifier) = BoxWithConstraints(modifier.background(Otx.colors.card).border(lineWidth(1.dp), Otx.colors.divider).padding(8.dp), Alignment.Center) {
    // The place of the player is low on phones.
    val isCompact = maxWidth <= 440.dp
    Column(
        Modifier
            .widthIn(max = 440.dp)
            .fillMaxWidth()
            .background(Otx.colors.background, Otx.shapes.small)
            .border(lineWidth(1.dp), Otx.colors.divider, Otx.shapes.small)
            .padding(if (isCompact) 8.dp else 24.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
        Arrangement.spacedBy(if (isCompact) 4.dp else 16.dp),
        Alignment.CenterHorizontally,
    ) {
        FtLoader(if (isCompact) LoaderSize.Inline else LoaderSize.Plain)
        if (!isLocalFile) Text(t("Video.Fetching Streams"), textAlign = TextAlign.Center, style = (if (isCompact) Otx.type.plain else Otx.type.plain.copy(fontSize = 18.sp, lineHeight = 23.4.sp)).copy(fontWeight = FontWeight.SemiBold))
        origin?.let { Text(it, color = Otx.colors.textSecondary, textAlign = TextAlign.Center, style = Otx.type.plain) }
    }
}

/** Takes the player's place for a stream that has not started. */
@Composable
internal fun UpcomingBox(text: String, modifier: Modifier = Modifier) = Box(modifier.cardBackground(Otx.shapes.small).border(lineWidth(1.dp), Otx.colors.divider, Otx.shapes.small), Alignment.Center) {
    Text(text, style = Otx.type.sectionTitle)
}

private val RETRY = Modifier.padding(vertical = 5.dp).height(44.dp)

/** Why the media does not play, and what the user can try. */
@Composable
internal fun ErrorPage(error: MediaError, ui: MediaUi, modifier: Modifier = Modifier) = Box(modifier.fillMaxWidth().verticalScroll(rememberScrollState()).background(Otx.colors.card).border(lineWidth(1.dp), Otx.colors.divider).padding(21.dp), Alignment.TopCenter) {
    Column(
        Modifier.widthIn(max = 640.dp).fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive },
        Arrangement.spacedBy(16.dp),
        Alignment.CenterHorizontally,
    ) {
        // As large as the icons of the web app, which reach over their line.
        Box(Modifier.size(48.dp), Alignment.Center) { FtIcon("circle-exclamation", null, Modifier.requiredSize(57.6.dp), Otx.colors.primary) }
        Text(error.title, Modifier.semantics { heading() }, textAlign = TextAlign.Center, style = Otx.type.pageTitle.userText())
        error.origin?.let { Text(it, color = Otx.colors.textSecondary, textAlign = TextAlign.Center, style = Otx.type.body) }
        Text(
            error.message,
            Modifier.fillMaxWidth().background(Otx.colors.background, Otx.shapes.small).padding(16.dp),
            Otx.colors.textSecondary, textAlign = TextAlign.Center, style = Otx.type.body,
        )
        error.hint?.let { Text(it, textAlign = TextAlign.Center, style = Otx.type.body) }
        error.retry?.let { FtButton(it, { ui.call("media.retry") }, RETRY, icon = "arrows-rotate") }
        error.chooseFile?.let { FtButton(it, { ui.call("media.chooseFile") }, RETRY, icon = "folder-open") }
        error.retryWithCookies?.let { FtButton(it, { ui.call("media.retry") { put("useCookies", true) } }, RETRY, icon = "cookie") }
    }
}
