package org.opentubex.app.library

import android.text.format.DateUtils
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import org.opentubex.app.core.t
import org.opentubex.app.design.BesideField
import org.opentubex.app.design.FieldAction
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtLinearProgress
import org.opentubex.app.design.FtTextField
import org.opentubex.app.design.Otx
import org.opentubex.app.design.SelectionContainer
import org.opentubex.app.design.ShownEffect
import org.opentubex.app.design.TooltipArea
import org.opentubex.app.design.linkStyles
import org.opentubex.app.design.outlineBounds
import org.opentubex.app.design.tabular
import org.opentubex.app.design.userText
import org.opentubex.app.items.act
import org.opentubex.app.items.cards.LinkedText
import org.opentubex.app.items.sheets.OpenUrl
import org.opentubex.app.model.ActiveVideo
import org.opentubex.app.model.DownloadHint

/** The folder that options save into instead of the one for all downloads. */
@Composable
internal fun OwnFolderField(name: String, placeholder: String, onBrowse: () -> Unit, onClear: () -> Unit) = Row(Modifier.padding(top = 23.dp).outlineBounds()) {
    FtTextField(
        name, {}, t("Settings.Download Settings.Download Folder"), Modifier.weight(1f), icon = "folder-open", placeholder = placeholder,
        readOnly = true, action = FieldAction("folder-open", t("Form Inputs.Browse"), onClick = onBrowse),
    )
    if (name.isNotEmpty()) BesideField { FtIconButton("xmark", t("Form Inputs.Use Default Path"), onClear) }
}

/** The characters of typed times that the core keeps, so that a field never shows others that it ignores. */
internal fun typedTime(text: String) = text.filter { it in '0'..'9' || it == ':' }

/** Breaks only between its parts, so that a narrow line keeps breaking at the same place while the numbers in it change. */
private fun unbroken(text: String) = text.split(" • ").joinToString(" • ") { it.replace(' ', '\u00A0').replace("/", "\u2060/\u2060") }

/** What tells about a download below its name. */
internal val detailStyle: TextStyle @Composable get() = Otx.type.plainSmall.copy(fontSize = 14.4.sp, lineHeight = 18.7.sp)

/** What a download does, and for how long if it reports no progress meanwhile. */
@Composable
internal fun DownloadStatus(text: String, since: Long?, modifier: Modifier = Modifier, style: TextStyle = detailStyle, color: Color = Otx.colors.textSecondary) {
    var elapsed by remember(since) { mutableStateOf("") }
    if (since != null) ShownEffect(since) {
        while (true) {
            elapsed = " " + DateUtils.formatElapsedTime(maxOf(0, (System.currentTimeMillis() - since) / 1000)).removePrefix("0")
            // On the full second, however long the composition took.
            delay(1000 - (System.currentTimeMillis() - since) % 1000)
        }
    }
    Text(unbroken(text) + elapsed, modifier, color, style = style.tabular())
}

/** The last line of yt-dlp, or how fast the download goes. The line keeps its place through all phases. */
@Composable
internal fun DownloadDetailLine(output: String?, transfer: String?, keepsPlace: Boolean, modifier: Modifier = Modifier) {
    val style = detailStyle.copy(lineHeight = 19.2.sp)
    if (output != null) CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        TooltipArea(output, modifier.fillMaxWidth()) {
            Text(output, color = Otx.colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis, style = style.copy(fontFamily = FontFamily.Monospace, fontSize = 12.8.sp))
        }
    } else if (transfer != null || keepsPlace) Text(transfer?.let(::unbroken).orEmpty(), modifier, Otx.colors.textSecondary, style = style.tabular())
}

/** The videos of a playlist that load at the same time. */
@Composable
internal fun ActiveVideos(videos: List<ActiveVideo>, modifier: Modifier = Modifier) {
    if (videos.isEmpty()) return
    Column(modifier.fillMaxWidth().padding(top = 4.dp, bottom = 8.dp).semantics { contentDescription = t("Downloads.Videos in Progress") }, Arrangement.spacedBy(6.dp)) {
        for (video in videos) Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
            val style = detailStyle.copy(fontSize = 13.6.sp, lineHeight = 17.6.sp)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TooltipArea(video.title, Modifier.weight(1f)) { Text(video.title, color = Otx.colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis, style = style.userText()) }
                Text(video.status, color = Otx.colors.textSecondary, maxLines = 1, style = style.tabular())
            }
            FtLinearProgress(video.percent?.let { percent -> { percent / 100f } }, Modifier.fillMaxWidth(), flat = true)
        }
    }
}

@Composable
internal fun DownloadWarning(text: String) = Row(Modifier.padding(vertical = 4.dp), Arrangement.spacedBy(4.dp)) {
    FtIcon("triangle-exclamation", null, Modifier.padding(top = 2.dp).size(16.dp), Otx.colors.primary)
    Text(text, color = Otx.colors.primary, style = detailStyle)
}

/** What went wrong, and what can help. */
@Composable
internal fun DownloadFailure(error: String?, hint: DownloadHint?) {
    if (error != null) SelectionContainer(Modifier.padding(vertical = 4.dp)) { Text(error, color = Otx.colors.errorText, style = Otx.type.plain) }
    if (hint == null) return
    hint.proxy?.let { Text(it, Modifier.padding(bottom = 4.dp), Otx.colors.textSecondary, style = detailStyle) }
    val styles = linkStyles()
    val text = remember(hint, styles) {
        buildAnnotatedString {
            append(hint.text)
            val start = hint.text.indexOf(hint.linkText)
            if (start >= 0) addLink(LinkAnnotation.Clickable(hint.url, styles) { act("shell.openExternalLink", OpenUrl(hint.url)) }, start, start + hint.linkText.length)
        }
    }
    LinkedText(text, detailStyle, Modifier.padding(bottom = 4.dp), Otx.colors.textSecondary)
}
