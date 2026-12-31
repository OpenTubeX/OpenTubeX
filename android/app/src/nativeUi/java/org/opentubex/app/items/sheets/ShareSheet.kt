package org.opentubex.app.items.sheets

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import org.opentubex.app.R
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtSwitch
import org.opentubex.app.design.Otx
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.scrollsWithBar
import org.opentubex.app.items.Effects
import org.opentubex.app.items.act
import org.opentubex.app.items.showSheet
import org.opentubex.app.model.ShareInput
import org.opentubex.app.model.ShareLink
import org.opentubex.app.model.ShareMenu
import org.opentubex.app.model.ShareSection
import org.opentubex.app.shell.Toast
import org.opentubex.app.shell.overlays.PromptPlace
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.overlays.promptInset

@Serializable
private data class TimestampInput(val url: String, val seconds: Double)

@Serializable
internal data class OpenUrl(val url: String)

/**
 * Offers to share, copy or open the address of a page.
 *
 * @param position in seconds of the video that plays, which the address can start at
 */
fun showShareMenu(input: ShareInput, position: (() -> Double?)? = null) {
    Core.scope.launch {
        val menu = try {
            Core.call<ShareInput, ShareMenu>("share.links", input)
        } catch (error: CoreException) {
            Effects.report(error)
            return@launch
        }
        launch(Dispatchers.Main) { showSheet(menu.title, prompt = PromptPlace(fillsPhones = false, fitsContent = true)) { close -> ShareLinks(menu, position, close) } }
    }
}

@Composable
private fun ColumnScope.ShareLinks(menu: ShareMenu, position: (() -> Double?)?, close: () -> Unit) {
    val context = LocalContext.current
    val seconds = remember { position?.invoke() }
    var includesTime by remember { mutableStateOf(false) }

    /** Runs [use] with the address, which starts the video where it is when that is asked for. */
    fun with(url: String, use: (String) -> Unit) {
        close()
        // The sheet and its scope are gone before the core answers.
        Core.scope.launch(Dispatchers.Main) {
            val shown = if (!includesTime || seconds == null) url else try {
                Core.call<TimestampInput, String>("share.withTimestamp", TimestampInput(url, seconds))
            } catch (error: CoreException) {
                url
            }
            use(shown)
        }
    }

    @Composable
    fun Actions(link: ShareLink) {
        if (!link.embed) ActionRow("share-nodes", t("Share.Share Link")) { with(link.shared) { context.shareText(it) } }
        ActionRow("copy", if (link.embed) t("Share.Copy Embed") else t("Share.Copy Link")) { with(link.shared) { context.copyLink(it, link.copied) } }
        ActionRow("globe", if (link.embed) t("Share.Open Embed") else t("Share.Open Link")) { with(link.opened) { act("shell.openExternalLink", OpenUrl(it)) } }
    }

    @Composable
    fun Section(section: ShareSection, modifier: Modifier = Modifier) = Column(modifier, Arrangement.spacedBy(2.dp)) {
        SectionHeader(section)
        section.links.forEachIndexed { place, link ->
            if (place > 0) Line()
            Actions(link)
        }
    }

    Column(Modifier.weight(1f, fill = false).scrollsWithBar().padding(horizontal = promptInset + 4.dp, vertical = 4.dp).widthIn(min = 264.dp).width(IntrinsicSize.Max), Arrangement.spacedBy(2.dp)) {
        if (menu.canIncludeTimestamp && seconds != null) {
            FtSwitch(t("Share.Include Timestamp"), includesTime, { includesTime = it }, Modifier.fillMaxWidth().padding(start = 6.dp, top = 2.dp, bottom = 4.dp), icon = "clock", trailing = true)
            Line(PaddingValues(bottom = 2.dp))
        }
        if (Otx.window.width > 450.dp) Row(Modifier.height(IntrinsicSize.Max)) {
            menu.sections.forEachIndexed { index, section ->
                if (index > 0) Spacer(Modifier.padding(4.dp, 8.dp).fillMaxHeight().width(lineWidth()).background(Otx.colors.divider))
                Section(section, Modifier.weight(1f))
            }
        }
        else menu.sections.forEachIndexed { index, section ->
            if (index > 0) Line()
            Section(section)
        }
    }
}

@Composable
private fun SectionHeader(section: ShareSection) = Row(Modifier.heightIn(min = 32.dp).padding(horizontal = 12.dp).semantics { heading() }, Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
    if (section.kind == "youtube") return@Row Image(painterResource(R.drawable.yt_logo_mono_dark), section.label, Modifier.size(62.4.dp, 14.dp), colorFilter = ColorFilter.tint(Otx.colors.text))
    if (section.kind == "invidious") Image(painterResource(R.drawable.invidious_logo), null, Modifier.size(18.dp), colorFilter = ColorFilter.tint(Otx.colors.text))
    Text(section.label, color = Otx.colors.textSecondary, style = Otx.type.supporting.copy(fontSize = 13.sp, fontWeight = FontWeight.SemiBold))
}

@Composable
private fun Line(margin: PaddingValues = PaddingValues(horizontal = 12.dp, vertical = 4.dp)) = Spacer(Modifier.padding(margin).fillMaxWidth().height(lineWidth()).background(Otx.colors.divider))

@Composable
private fun ActionRow(icon: String, label: String, onClick: () -> Unit) = SheetRow(onClick, minHeight = 40.dp) {
    FtIcon(icon, null, Modifier.size(18.dp, 19.2.dp), Otx.colors.textSecondary)
    Text(label, Modifier.weight(1f), style = Otx.type.plain)
}

/** Hands text to another app of the user's choice. */
fun Context.shareText(text: String) {
    val intent = Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try {
        startActivity(intent)
    } catch (error: ActivityNotFoundException) {
        ShellOverlays.toast(Toast(error.message.orEmpty(), "circle-exclamation"))
    }
}

/** @param message shows once it is copied */
fun Context.copyLink(text: String, message: String? = null) {
    getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("URL", text))
    // Android 13 and later show what was copied themselves, but not which of the links it was.
    if (message != null) ShellOverlays.toast(message, "copy")
}
