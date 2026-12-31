package org.opentubex.app.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.*

private const val SYNC = "Settings.Sync Settings"
private const val FIRST_ENTRIES = 3
private const val ENTRIES = 100

// --- What other devices changed

@Serializable
private data class ActivityInput(val limit: Int)

@Immutable
@Serializable
private class SyncActivity(val count: Int = 0, val entries: List<ActivityEntry> = emptyList())

@Immutable
@Serializable
private class ActivityEntry(
    val id: String,
    val message: String,
    val icon: String? = null,
    /** The setting that it is about, where this device has it. */
    val setting: String? = null,
    /** How the message names it. */
    val settingName: String = "",
    val time: String = "",
    val date: String = "",
)

@Serializable
private class SettingInput(val setting: String)

internal fun PageItems.syncActivityItems() = card("activity", divided = false, edges = PaddingValues(bottom = 20.dp), inset = 12.dp) { ActivityCard() }

/** A card of its own within the one of the page. */
@Composable
private fun SyncCard(content: @Composable ColumnScope.() -> Unit) = Column(
    Modifier.padding(top = 20.dp * Otx.density).fillMaxWidth().background(Otx.colors.cardInset, Otx.shapes.extraLarge).padding(if (Otx.window.width <= 700.dp) 16.dp else 20.dp), content = content,
)

@Composable
private fun SyncCardTitle(title: String, icon: String, modifier: Modifier, hint: String? = null) = Row(modifier, Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
    if (Otx.window.width > 480.dp) {
        ControlFillScope {
            Box(Modifier.size(44.dp).background(Otx.colors.primary, remember { PolygonShape(OtxPolygons.cookie9) }), Alignment.Center) { FtIcon(icon, null, Modifier.size(24.dp), Otx.colors.onPrimary) }
        }
    }
    Column {
        Text(title, Modifier.semantics { heading() }, style = cardTitleStyle())
        if (hint != null) Text(hint, Modifier.padding(top = 3.dp), Otx.colors.textSecondary, style = Otx.type.plain.copy(lineHeight = 22.4.sp))
    }
}

@Composable
private fun cardTitleStyle() = Otx.type.plain.copy(fontSize = 20.sp, lineHeight = 26.sp, fontWeight = FontWeight.SemiBold)

/** The entries of a [SyncCard] form one group: large outer corners, tight inner ones. */
@Composable
private fun entryShape(index: Int, count: Int): Shape {
    val roundness = Otx.shapes.roundness
    val top = (if (index == 0) 20.dp else 4.dp) * roundness
    val bottom = (if (index == count - 1) 20.dp else 4.dp) * roundness
    return RoundedCornerShape(top, top, bottom, bottom)
}

@Composable
private fun ActivityCard() {
    val scope = LocalSettingsScope.current
    var showsAll by rememberSaveable { mutableStateOf(false) }
    val activity = rememberSlice<ActivityInput, SyncActivity>("settings.syncActivity", ActivityInput(if (showsAll) ENTRIES else FIRST_ENTRIES)).value ?: SyncActivity()
    LaunchedEffect(Unit) { Core.launch("settings.refreshSyncActivity", NoInput) }
    val hasMore = activity.count > FIRST_ENTRIES
    SyncCard {
        val title = t("$SYNC.Activity")
        BoxWithConstraints(Modifier.padding(bottom = 20.dp)) {
            // The long label is for where it leaves the title in one line, beside the icons and the room around them.
            val texts = rememberTextMeasurer()
            val label = t("$SYNC.Clear Activity")
            val needed = texts.measure(title, cardTitleStyle()).size.width + texts.measure(label, Otx.type.label).size.width
            val clear = if (with(LocalDensity.current) { needed.toDp() } + (if (Otx.window.width > 480.dp) 191.dp else 133.dp) <= maxWidth) label else t("Tab Organizer.Clear")
            Row(Modifier.padding(vertical = 5.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                SyncCardTitle(title, "clock-rotate-left", Modifier.weight(1f))
                FtButton(clear, {
                    scope.overlays.confirm(t("$SYNC.Clear Activity"), t("$SYNC.Clear Activity Hint"), t("$SYNC.Clear Activity"), "trash") { scope.actions.run { tell("settings.clearSyncActivity") } }
                }, icon = "trash", tone = Tone.Primary, enabled = activity.count > 0)
                FtIconButton("arrows-rotate", t("Theme Discovery.Refresh"), { scope.actions.run { tell("settings.refreshSyncActivity") } }, variant = IconButtonVariant.Primary, size = 44.dp)
            }
        }
        if (activity.entries.isEmpty()) Text(t("$SYNC.No Activity"), style = Otx.type.plain)
        Column(if (showsAll) Modifier.heightIn(max = minOf(384.dp, Otx.window.height / 2)).scrollsWithBar() else if (hasMore) Modifier.fadesOut() else Modifier, Arrangement.spacedBy(2.dp)) {
            activity.entries.forEachIndexed { index, entry -> ActivityRow(entry, entryShape(index, activity.entries.size)) }
        }
        if (activity.entries.isNotEmpty()) Spacer(Modifier.height(14.dp))
        if (hasMore) FtButton({ showsAll = !showsAll }, Modifier.align(Alignment.CenterHorizontally), tone = Tone.Primary) {
            Text(t(if (showsAll) "Description.Collapse Description" else "$SYNC.Show More"), Modifier.padding(start = 7.dp), style = Otx.type.plain.copy(fontWeight = FontWeight.Medium))
            FtIcon("angle-down", null, Modifier.padding(end = 3.dp).size(19.2.dp).rotate(if (showsAll) 180f else 0f))
        }
    }
}

/** The last entry turns transparent, which shows that there are more. */
private fun Modifier.fadesOut(): Modifier = graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent {
    drawContent()
    drawRect(Brush.verticalGradient(listOf(Color.Black, Color.Transparent), startY = size.height - 48.dp.toPx(), endY = size.height), blendMode = BlendMode.DstIn)
}

@Composable
private fun ActivityRow(entry: ActivityEntry, shape: Shape) = Row(
    Modifier.fillMaxWidth().background(Otx.colors.card, shape).padding(start = 16.dp, top = 14.dp, end = 20.dp, bottom = 14.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically,
) {
    val scope = LocalSettingsScope.current
    TonalCircle(entry.icon ?: "arrows-rotate", 40.dp, 21.6.dp)
    Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
        val links = TextLinkStyles(SpanStyle(Otx.colors.primary, fontWeight = FontWeight.SemiBold, textDecoration = TextDecoration.Underline))
        Text(
            buildAnnotatedString {
                append(entry.message)
                val start = entry.message.indexOf(entry.settingName)
                if (entry.setting != null && start >= 0) addLink(LinkAnnotation.Clickable("setting", links) {
                    scope.actions.run { Core.call<SettingInput, SettingPlace?>("settings.locate", SettingInput(entry.setting))?.let(scope.place::open) }
                }, start, start + entry.settingName.length)
            },
            style = Otx.type.plain.copy(lineHeight = 22.4.sp),
        )
        Text(entry.time, color = Otx.colors.textSecondary, style = Otx.type.plain.copy(fontSize = 13.sp, lineHeight = 17.sp))
    }
}

/** An icon on a light tint of the primary color, or on all of it where it [stands out][isStrong]. */
@Composable
private fun TonalCircle(icon: String, size: Dp, iconSize: Dp, isStrong: Boolean = false) {
    val colors = Otx.colors
    Box(Modifier.size(size).background(if (isStrong) colors.primary else colors.primary.copy(alpha = 0.16f).compositeOver(colors.card), CircleShape), Alignment.Center) {
        FtIcon(icon, null, Modifier.size(iconSize), if (isStrong) colors.onPrimary else colors.primary)
    }
}

// --- Devices

@Immutable
@Serializable
internal class SyncDevices(val hasPassword: Boolean = false, val devices: List<SyncDevice> = emptyList())

@Immutable
@Serializable
internal class SyncDevice(
    val id: String,
    val name: String,
    val icon: String? = null,
    val system: String = "",
    val isCurrent: Boolean = false,
    val signedIn: String = "",
    val lastActive: String = "",
    val expires: String = "",
    val losesTabs: Boolean = false,
)

@Serializable
private class DeviceName(val id: String, val name: String)

@Serializable
private class RevokeInput(val id: String, val deletesTabs: Boolean)

internal fun PageItems.syncDeviceItems() = card("devices", divided = false, edges = PaddingValues(bottom = 20.dp), inset = 12.dp) { DeviceCard() }

@Composable
private fun DeviceCard() {
    val scope = LocalSettingsScope.current
    val state = rememberSlice<SyncDevices>("settings.syncDevices").value ?: SyncDevices()
    var error by remember { mutableStateOf("") }
    var isLoading by remember { mutableStateOf(true) }
    var attempt by remember { mutableStateOf(0) }
    var renamed by remember { mutableStateOf<SyncDevice?>(null) }
    LaunchedEffect(attempt) {
        isLoading = true
        try {
            tell("settings.loadSyncDevices")
            error = ""
        } catch (failure: CoreException) {
            if (!failure.isRestart) error = failure.message.orEmpty()
        }
        isLoading = false
    }
    SyncCard {
        Row(Modifier.padding(bottom = 20.dp), Arrangement.spacedBy(16.dp), if (Otx.window.width <= 480.dp) Alignment.Top else Alignment.CenterVertically) {
            SyncCardTitle(t("$SYNC.Devices"), "devices", Modifier.weight(1f), t("$SYNC.Devices Hint"))
            FtIconButton("arrows-rotate", t("$SYNC.Refresh Devices"), { attempt++ }, variant = IconButtonVariant.Primary, size = 44.dp, enabled = !isLoading)
        }
        ErrorText(error)
        if (isLoading && state.devices.isEmpty()) FtLoader(LoaderSize.Compact, Modifier.align(Alignment.CenterHorizontally))
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            state.devices.forEachIndexed { index, device ->
                DeviceEntry(device, entryShape(index, state.devices.size), { renamed = device }) { scope.confirmRevoke(device) { error = it } }
            }
        }
    }
    renamed?.let { device -> RenameDeviceDialog(device) { renamed = null } }
}

@Composable
private fun DeviceEntry(device: SyncDevice, shape: Shape, onRename: () -> Unit, onRevoke: () -> Unit) {
    val colors = Otx.colors
    val width = Otx.window.width
    val space = if (width <= 700.dp) 16.dp else 20.dp
    val actions = @Composable {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FtIconButton("pen-to-square", t("$SYNC.Rename Device"), onRename, variant = IconButtonVariant.Base, size = 44.dp)
            FtIconButton("trash", t("$SYNC.Revoke Session"), onRevoke, variant = IconButtonVariant.Destructive, size = 44.dp)
        }
    }
    Row(Modifier.fillMaxWidth().background(if (device.isCurrent) colors.primary.copy(alpha = 0.14f).compositeOver(colors.card) else colors.card, shape).padding(space), Arrangement.spacedBy(16.dp)) {
        if (width > 480.dp) {
            if (device.isCurrent) ControlFillScope { TonalCircle(device.icon ?: "devices", 56.dp, 28.8.dp, isStrong = true) }
            else TonalCircle(device.icon ?: "devices", 56.dp, 28.8.dp)
        }
        Column(Modifier.weight(1f)) {
            FlowRow(Modifier.heightIn(min = 44.dp), Arrangement.spacedBy(12.dp), Arrangement.spacedBy(8.dp, Alignment.CenterVertically), Alignment.CenterVertically) {
                Text(device.name.ifEmpty { t("$SYNC.Unknown Device") }, Modifier.semantics { heading() }, style = Otx.type.plain.copy(fontSize = 18.sp, lineHeight = 23.sp, fontWeight = FontWeight.SemiBold))
                if (device.isCurrent) ControlFillScope {
                    Text(
                        t("$SYNC.Current Device"), Modifier.background(Otx.colors.primary, Otx.shapes.full).padding(10.dp, 6.dp), Otx.colors.onPrimary, maxLines = 1,
                        style = Otx.type.plain.copy(fontSize = 12.sp, lineHeight = 12.sp, fontWeight = FontWeight.SemiBold),
                    )
                }
            }
            DeviceDetails(device)
            if (width <= 700.dp) Box(Modifier.padding(top = 16.dp)) { actions() }
        }
        if (width > 700.dp) actions()
    }
}

@Composable
private fun DeviceDetails(device: SyncDevice) = BoxWithConstraints(Modifier.padding(top = 12.dp)) {
    val details = listOf(
        Triple("display", "Operating System", device.system), Triple("calendar-days", "Session Created", device.signedIn),
        Triple("clock", "Last Active", device.lastActive), Triple("clock-rotate-left", "Session Expires", device.expires),
    ).filter { it.third.isNotEmpty() }
    val columns = if (maxWidth >= 864.dp) 4 else if (maxWidth < 352.dp) 1 else 2
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (row in details.chunked(columns)) Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(6.dp)) {
            for ((icon, label, value) in row) {
                Column(Modifier.weight(1f).fillMaxHeight().background(Otx.colors.text.copy(alpha = 0.05f), Otx.shapes.large).padding(12.dp, 10.dp), Arrangement.spacedBy(4.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.4.dp), verticalAlignment = Alignment.CenterVertically) {
                        FtIcon(icon, null, Modifier.size(16.dp), Otx.colors.primary)
                        Text(t("$SYNC.$label"), color = Otx.colors.textSecondary, style = Otx.type.plain.copy(fontSize = 12.sp, lineHeight = 15.6.sp))
                    }
                    Text(value, Modifier.padding(start = 22.4.dp), style = Otx.type.plain.copy(fontSize = 14.4.sp, lineHeight = 19.4.sp, fontWeight = FontWeight.Medium))
                }
            }
            repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
        }
    }
}

@Composable
private fun RenameDeviceDialog(device: SyncDevice, onClosed: () -> Unit) {
    val actions = LocalSettingsScope.current.actions
    var name by remember { mutableStateOf(device.name) }
    var error by remember { mutableStateOf("") }
    var isBusy by remember { mutableStateOf(false) }
    FormDialog(t("$SYNC.Rename Device"), onClosed, 800.dp, bottom = 22.dp, buttons = { close ->
        FtButton(t("$SYNC.Save Device Name"), {
            isBusy = true
            actions.run({ isBusy = false }) {
                try {
                    tell("settings.renameSyncDevice", DeviceName(device.id, name))
                    close()
                } catch (failure: CoreException) {
                    error = failure.message.orEmpty()
                }
                isBusy = false
            }
        }, icon = "floppy-disk", tone = Tone.Primary, enabled = !isBusy)
        FtButton(t("Cancel"), close, icon = "xmark")
    }) {
        CenteredField(width = 512.dp) {
            FtTextField(name, { name = it; error = "" }, t("$SYNC.Device Name"), icon = "devices", supportingText = error.ifEmpty { null }, isError = error.isNotEmpty(), enabled = !isBusy, maxLength = 80)
        }
    }
}

private fun SettingsScope.confirmRevoke(device: SyncDevice, losesTabs: Boolean = device.losesTabs, onError: (String) -> Unit) {
    val message = listOfNotNull(
        if (device.isCurrent) t("$SYNC.Revoke Current Session Warning") else t("$SYNC.Revoke Session Warning", "device" to device.name), t("$SYNC.Revoke Session Tabs Warning").takeIf { losesTabs },
    ).joinToString("\n\n")
    overlays.confirm(t("$SYNC.Revoke Session Confirmation"), message, t("$SYNC.Confirm Revoke Session"), "trash") {
        actions.run {
            try {
                // Its other logins can have ended since the list was read, and then its tabs go too.
                if (Core.call<RevokeInput, String?>("settings.revokeSyncDevice", RevokeInput(device.id, losesTabs)) == "losesTabs") confirmRevoke(device, losesTabs = true, onError)
            } catch (failure: CoreException) {
                onError(failure.message.orEmpty())
            }
        }
    }
}
