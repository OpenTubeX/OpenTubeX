package org.opentubex.app.library

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.input.key.type
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonColor
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtCheckbox
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtLinearProgress
import org.opentubex.app.design.IconButtonVariant
import org.opentubex.app.design.Otx
import org.opentubex.app.design.Tone
import org.opentubex.app.design.tabKeys
import org.opentubex.app.design.tabular
import org.opentubex.app.items.Effects
import org.opentubex.app.items.GroupActionChip
import org.opentubex.app.items.GroupChip
import org.opentubex.app.items.GroupChips
import org.opentubex.app.items.act
import org.opentubex.app.items.cards.CardPlace
import org.opentubex.app.items.cards.WrapRow
import org.opentubex.app.items.sheets.GroupInput
import org.opentubex.app.items.sheets.showGroupEditor
import org.opentubex.app.model.GroupTab
import org.opentubex.app.model.RepairPreview
import org.opentubex.app.model.RepairStatus
import org.opentubex.app.settings.FormDialog
import org.opentubex.app.shell.NoInput

/** Asks the core for something, and shows why when it can't. */
internal suspend inline fun <reified Input, reified Result> ask(method: String, input: Input): Result? = try {
    Core.call<Input, Result?>(method, input)
} catch (error: CoreException) {
    Effects.report(error)
    null
}

/**
 * Text that the user types while the core keeps it as well. What the core sends
 * back belongs to an earlier key, so it only counts when nothing was typed since.
 */
@Stable
internal class TypedText(initial: String, private val send: (String) -> Unit) {
    var value by mutableStateOf(initial)
        private set
    private var sent: String? = null

    fun type(text: String) {
        // The core would not answer with what it already has, so nothing would clear [sent].
        if (text == value) return
        value = text
        sent = text
        send(text)
    }

    /** Takes over what changed without the user typing, such as a search that another page cleared. */
    fun follow(saved: String) {
        if (saved == sent) sent = null else if (sent == null) value = saved
    }
}

@Composable
internal fun rememberTypedText(saved: String, onType: (String) -> Unit): TypedText {
    val send by rememberUpdatedState(onType)
    val text = remember { TypedText(saved) { send(it) } }
    LaunchedEffect(saved) { text.follow(saved) }
    return text
}

/** The corners of a row in a connected list: large ones at its ends, and small ones between its rows. */
@Composable
internal fun segmentShape(place: CardPlace): Shape {
    val outer = 20.dp * Otx.shapes.roundness
    val inner = 4.dp * Otx.shapes.roundness
    val top = if (place.isFirst) outer else inner
    val bottom = if (place.isLast) outer else inner
    return RoundedCornerShape(top, top, bottom, bottom)
}

/** Something on a page that belongs together, on a surface of its own. */
@Composable
internal fun Inset(modifier: Modifier = Modifier, radius: Dp = 16.dp, padding: Dp = 16.dp, content: @Composable ColumnScope.() -> Unit) =
    Column(modifier.fillMaxWidth().background(Otx.colors.cardInset, Otx.shapes.corner(radius)).padding(padding), content = content)

// --- Groups

@Serializable
private data class SelectGroup(val kind: String, val id: String?)

@Serializable
private data class PinGroup(val id: String, val pinned: Boolean)

/**
 * The groups of playlists or channels, everything, and what is in no group. The
 * selected group can be edited, and those of channels go to the navigation too.
 *
 * @param kind `playlist` or `subscription`
 */
@Composable
internal fun GroupBar(kind: String, groups: List<GroupTab>, selected: String?, modifier: Modifier = Modifier) = WrapRow(
    4.dp, modifier.fillMaxWidth().selectableGroup().tabKeys(groups.map(GroupTab::id), selected) { act("groups.select", SelectGroup(kind, it)) }, rowGap = 4.dp,
) {
    for (group in groups) GroupChip(group, group.id == selected) { act("groups.select", SelectGroup(kind, group.id)) }
    // The first one is everything, and the last one what is in no group.
    val group = groups.drop(1).dropLast(1).find { it.id == selected }
    if (group?.id != null) {
        if (kind == "subscription") {
            val pinned by rememberSetting("pinnedSubscriptionGroupIds", emptyList<String>())
            val isPinned = group.id in pinned
            FtIconButton(
                if (isPinned) "thumbtack-slash" else "thumbtack", t(if (isPinned) "User Playlists.Unpin from Navigation" else "User Playlists.Pin to Navigation"),
                { act("feeds.pinGroup", PinGroup(group.id, !isPinned)) }, size = 48.dp, iconSize = 21.6.dp, variant = if (isPinned) IconButtonVariant.Accent else IconButtonVariant.Plain, selected = isPinned,
            )
        }
        FtIconButton("pencil", t("Subscription Groups.Edit Group"), { showGroupEditor(GroupInput(kind, group.id)) }, size = 48.dp, iconSize = 21.6.dp)
    }
    val add = t("Subscription Groups.New Group")
    GroupActionChip(add, { showGroupEditor(GroupInput(kind)) }, isDashed = true) {
        FtIcon("plus", null, Modifier.size(GroupChips.icon))
        Text(add, maxLines = 1)
    }
}

// --- Repairs of missing details

@Serializable
private data class RepairKind(val kind: String)

@Serializable
private data class StartRepair(val kind: String, val playlistIds: List<String> = emptyList(), val useCookies: Boolean = false)

/** How far a repair is, until the user closes it. [kind] is `history` or `playlists`. */
@Composable
internal fun RepairCard(kind: String, repair: RepairStatus, modifier: Modifier = Modifier) = Inset(modifier) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        FtIcon("wrench", null, Modifier.size(20.dp))
        Text(repair.phase.orEmpty(), Modifier.weight(1f).semantics { heading(); liveRegion = LiveRegionMode.Polite }, style = Otx.type.rowTitle)
        if (repair.running) FtButton(t("Cancel"), { act("repair.cancel", NoInput()) }, icon = "xmark")
        else FtButton(t("Close"), { act("repair.close", RepairKind(kind)) }, icon = "xmark")
    }
    Text(repair.progress, Modifier.padding(vertical = 12.dp), Otx.colors.textSecondary, style = Otx.type.supporting.tabular().copy(fontWeight = FontWeight.Medium))
    val fraction = repair.fraction
    FtLinearProgress(if (repair.running && fraction == null) null else ({ fraction ?: 0f }), Modifier.fillMaxWidth(), flat = !repair.running)
    repair.error?.let { Text(it, Modifier.padding(top = 12.dp), Otx.colors.errorText, style = Otx.type.body) }
}

/**
 * Explains a repair before it starts.
 *
 * @param preview what the core says about cookies for it, null until it answered
 * @param playlistIds those to repair, null for the history
 * @param notice about how long it can take
 * @param choice more to choose before the details, such as the playlists
 */
@Composable
internal fun RepairDialog(
    title: String,
    description: String,
    preview: RepairPreview?,
    playlistIds: List<String>?,
    onClosed: () -> Unit,
    notice: String? = null,
    choice: (@Composable ColumnScope.() -> Unit)? = null,
) {
    var useCookies by remember { mutableStateOf(false) }
    val isReady = preview != null && !preview.busy && playlistIds?.isEmpty() != true
    FormDialog(title, onClosed, 520.dp, fillsPhones = false, icon = "wrench", buttons = { close ->
        FtButton(t("Cancel"), close, icon = "xmark", color = ButtonColor(Otx.colors.cardInset, Otx.colors.text))
        FtButton(t("History.Start Repair"), {
            close()
            act("repair.start", StartRepair(if (playlistIds == null) "history" else "playlists", playlistIds.orEmpty(), useCookies))
        }, icon = "wrench", tone = Tone.Primary, enabled = isReady)
    }) {
        val text = Otx.type.plain.copy(lineHeight = 25.6.sp)
        Text(description, Modifier.padding(top = 12.dp, bottom = 4.dp), style = text)
        choice?.invoke(this)
        val line = Otx.colors.primary
        Text(
            t("History.Repair Details"),
            Modifier
                .fillMaxWidth()
                .clip(Otx.shapes.small)
                .background(Otx.colors.cardInset)
                .drawBehind { drawRect(line, Offset(if (layoutDirection == LayoutDirection.Rtl) size.width - 3.dp.toPx() else 0f, 0f), Size(3.dp.toPx(), size.height)) }
                .padding(start = 19.dp, top = 16.dp, end = 16.dp, bottom = 16.dp),
            style = text,
        )
        if (preview?.cookies == true) FtCheckbox(t("History.Repair Use Cookies"), useCookies, { useCookies = it }, Modifier.padding(horizontal = 16.dp))
        if (preview?.suggestsCookies == true && !useCookies) Text(t("History.Repair Cookies Hint"), color = Otx.colors.textSecondary, style = Otx.type.supporting)
        // Without it, the details keep their distance from the buttons.
        if (notice == null) Spacer(Modifier) else Text(notice, color = Otx.colors.textSecondary, style = text.copy(fontSize = 14.4.sp, lineHeight = 23.sp))
    }
}
