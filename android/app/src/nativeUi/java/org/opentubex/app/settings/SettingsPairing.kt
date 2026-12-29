package org.opentubex.app.settings

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.*

private const val SYNC = "Settings.Sync Settings"
private const val CODE_LENGTH = 2048

/** Where pairing is, see src/nativeCore/api/settingsPairing.js. */
@Immutable
@Serializable
private class PairingState(
    val role: String,
    val stage: String,
    val error: String? = null,
    /** The other server that a code belongs to. */
    val serverUrl: String? = null,
    val qr: QrCode? = null,
    val code: String? = null,
    val expires: String? = null,
    val comparisonCode: String? = null,
    val verificationCode: String? = null,
    val request: PairingRequest? = null,
    /** An approval that failed can go on where it stopped. */
    val canRetry: Boolean = false,
)

/** The dark modules of a QR code as ones, row by row. */
@Immutable
@Serializable
private class QrCode(val size: Int, val modules: String)

@Immutable
@Serializable
private class PairingRequest(val origin: String, val username: String, val deviceName: String)

@Serializable
private class ReceiveInput(val serverUrl: String, val deviceName: String, val invite: String? = null)

@Serializable
private class CodeInput(val code: String)

/** What the dialog shows before the core has a part in it. */
private enum class PairingStep { Name, Scan, Type }

/**
 * Joins the account of another device, which has to approve that.
 *
 * @param canCreate whether the server at [serverUrl] pairs devices. The code of the other device names its own.
 */
@Composable
internal fun ReceivePairingDialog(serverUrl: String, canCreate: Boolean, onClosed: () -> Unit) {
    val actions = LocalSettingsScope.current.actions
    val state = rememberPairing()
    val suggested = rememberCall<NoInput, String>("settings.pairingDeviceName", NoInput).value
    var step by remember { mutableStateOf(PairingStep.Name) }
    var name by remember { mutableStateOf<String?>(null) }
    var typed by remember { mutableStateOf("") }
    var error by remember { mutableStateOf("") }
    val device = name ?: suggested.orEmpty()
    fun start(invite: String? = null) {
        error = ""
        actions.run {
            try {
                tell("settings.receivePairing", ReceiveInput(serverUrl, device, invite))
            } catch (failure: CoreException) {
                // The code stays with the field, as it may only have a typo.
                if (invite != null) typed = invite
                step = if (invite == null) PairingStep.Name else PairingStep.Type
                error = failure.message.orEmpty()
            }
        }
    }
    PairingDialog(t("$SYNC.Pair With Existing Device"), state, onClosed) {
        when (state?.stage) {
            null -> when (step) {
                PairingStep.Name -> {
                    Paragraph(t("$SYNC.Pairing Device Name Hint"))
                    DialogField {
                        FtTextField(device, { name = it }, t("$SYNC.Device Name"), icon = "devices", placeholder = t("Form Inputs.Example", "example" to t("$SYNC.Desktop Device")), maxLength = 80, onSubmit = { if (device.isNotBlank()) { if (canCreate) start() else step = PairingStep.Scan } })
                    }
                    ErrorText(error)
                    PairingButtons {
                        if (canCreate) FtButton(t("$SYNC.Create Pairing Code"), { start() }, icon = "key", tone = Tone.Primary, enabled = device.isNotBlank())
                        FtButton(t("$SYNC.Use Pairing Invite"), { step = PairingStep.Scan }, icon = "qrcode", enabled = device.isNotBlank())
                    }
                }
                PairingStep.Scan -> ScanStep(t("$SYNC.Pairing Invite Scan Hint"), { start(it) }, { step = PairingStep.Type; error = it }) {}
                PairingStep.Type -> TypeStep(t("$SYNC.Pairing Invite Entry Hint"), "opentubex-pairing-invite:…", typed, { typed = it; error = "" }, error, { start(typed) }, { step = PairingStep.Scan }) {}
            }
            "switchServer" -> {
                Paragraph(t("$SYNC.Pairing Server Mismatch"), weight = FontWeight.SemiBold)
                ServerAddress(state)
                Paragraph(t("$SYNC.Pairing Switch Server Hint"))
                PairingButtons { FtButton(t("$SYNC.Pairing Switch Server"), { actions.run { tell("settings.switchPairingServer") } }, icon = "check", tone = Tone.Primary) }
            }
            "creating" -> Waiting(t("$SYNC.${if (step == PairingStep.Name) "Creating Pairing Code" else "Checking Pairing Request"}"))
            "waiting" -> {
                if (state.comparisonCode != null) {
                    ComparedCode(t("$SYNC.Compare Pairing Codes"), state.comparisonCode, t("$SYNC.Pairing Invite Code Hint"))
                } else {
                    SharedCode(state, t("$SYNC.Pairing QR Alt", "device" to device), t("$SYNC.Scan Pairing Code"), t("$SYNC.Text Pairing Code Hint"))
                    Paragraph(t("$SYNC.Pairing QR Warning"), weight = FontWeight.SemiBold)
                }
                Expiry(state)
            }
            "confirm" -> {
                ComparedCode(t("$SYNC.Compare Pairing Codes"), state.verificationCode.orEmpty(), t("$SYNC.Pairing Code Match Hint"))
                PairingButtons { FtButton(t("$SYNC.Pairing Codes Match"), { actions.run { tell("settings.confirmPairing") } }, icon = "check", tone = Tone.Primary) }
            }
            "finishing" -> Waiting(t("$SYNC.${if (state.verificationCode == null) "Verifying Pairing" else "Completing Pairing"}"))
            "done" -> Waiting(t("$SYNC.Pairing Completed"))
            else -> {
                ErrorText(state.error.orEmpty())
                PairingButtons { FtButton(t("$SYNC.Try Again"), { step = PairingStep.Name; actions.run { tell("settings.closePairing") } }, icon = "arrows-rotate") }
            }
        }
    }
}

/** Lets another device join the account of this one. */
@Composable
internal fun ApprovePairingDialog(onClosed: () -> Unit) {
    val actions = LocalSettingsScope.current.actions
    val state = rememberPairing()
    var step by remember { mutableStateOf(PairingStep.Scan) }
    var typed by remember { mutableStateOf("") }
    var cameraError by remember { mutableStateOf("") }
    fun read(code: String) = actions.run { tell("settings.readPairingCode", CodeInput(code)) }
    fun restart(next: PairingStep) {
        step = next
        actions.run { tell("settings.closePairing") }
    }
    val inviteButton: @Composable () -> Unit = { FtButton(t("$SYNC.Show Pairing Invite"), { actions.run { tell("settings.showPairingInvite") } }, icon = "qrcode") }
    PairingDialog(t("$SYNC.Pair Another Device"), state, onClosed) {
        when (state?.stage) {
            null -> if (step == PairingStep.Type) {
                TypeStep(t("$SYNC.Pairing Code Entry Hint"), "opentubex-pairing:…", typed, { typed = it; cameraError = "" }, cameraError, { read(typed) }, { step = PairingStep.Scan }, inviteButton)
            } else {
                ScanStep(t("$SYNC.Pairing Scan Hint"), { read(it) }, { step = PairingStep.Type; cameraError = it }, inviteButton)
            }
            "invite" -> {
                SharedCode(state, t("$SYNC.Pairing Invite QR Alt"), t("$SYNC.Scan Pairing Invite"), t("$SYNC.Pairing Invite Text Hint"))
                Paragraph(t("$SYNC.Pairing Invite Warning"), weight = FontWeight.SemiBold)
                Expiry(state)
                PairingButtons { FtButton(t("$SYNC.Scan QR Code"), { restart(PairingStep.Scan) }, icon = "qrcode") }
            }
            "confirm" -> {
                if (state.comparisonCode != null) ComparedCode(t("$SYNC.Compare Pairing Codes"), state.comparisonCode, t("$SYNC.Pairing Invite Approval Hint"))
                else Paragraph(t("$SYNC.Pairing Approval Warning"), weight = FontWeight.SemiBold)
                state.request?.let { request ->
                    for ((label, value) in listOf("Server URL" to request.origin, "Username" to request.username, "Device Name" to request.deviceName)) {
                        if (value.isNotEmpty()) Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(3.dp)) {
                            Text(t("$SYNC.$label"), color = Otx.colors.textSecondary, style = Otx.type.plain.copy(fontSize = 14.4.sp, lineHeight = 18.5.sp))
                            Text(value, style = Otx.type.plain)
                        }
                    }
                }
                PairingButtons { FtButton(t("$SYNC.Approve Pairing"), { actions.run { tell("settings.approvePairing") } }, icon = "check", tone = Tone.Primary) }
            }
            "approving" -> Waiting(t("$SYNC.Approving Pairing Request"))
            "approved" -> if (state.comparisonCode != null) {
                // The other device goes on by itself, as the codes were compared before.
                Paragraph(t("$SYNC.Pairing Invite Approved"))
            } else {
                ComparedCode(t("$SYNC.Compare Pairing Codes"), state.verificationCode.orEmpty(), t("$SYNC.Pairing Approval Code Hint"))
            }
            else -> {
                ErrorText(state.error.orEmpty())
                ServerAddress(state)
                PairingButtons {
                    if (state.canRetry) FtButton(t("$SYNC.Try Again"), { actions.run { tell("settings.approvePairing") } }, icon = "arrows-rotate")
                    FtButton(t("$SYNC.Scan Again"), { restart(PairingStep.Scan) }, icon = "qrcode")
                    FtButton(t("$SYNC.Enter Pairing Code"), { restart(PairingStep.Type) }, icon = "keyboard")
                }
            }
        }
    }
}

@Composable
private fun rememberPairing(): PairingState? {
    // An ended session is null as well, which the cache of other slices would hide.
    val state = remember { mutableStateOf<PairingState?>(null) }
    LaunchedEffect(Unit) { Core.slice<PairingState?>("settings.pairing").collect { state.value = it } }
    return state.value
}

/** Closing it ends the pairing, also on the server. */
@Composable
private fun PairingDialog(title: String, state: PairingState?, onClosed: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    DisposableEffect(Unit) { onDispose { Core.launch("settings.closePairing", NoInput) } }
    val closed by rememberUpdatedState(onClosed)
    LaunchedEffect(state?.stage) { if (state?.stage == "done") closed() }
    FormDialog(title, onClosed, 800.dp, bottom = 2.dp, buttons = { close -> FtButton(t(if (state?.stage == "approved") "Close" else "Cancel"), close, icon = "xmark") }) {
        Column(Modifier.padding(top = 31.dp, bottom = 12.dp).widthIn(max = 608.dp).fillMaxWidth().align(Alignment.CenterHorizontally), Arrangement.spacedBy(16.dp), content = content)
        HorizontalDivider(thickness = lineWidth(), color = Otx.colors.divider)
    }
}

@Composable
private fun ServerAddress(state: PairingState) {
    if (state.serverUrl != null) Paragraph(state.serverUrl)
}

@Composable
private fun PairingButtons(content: @Composable () -> Unit) = FtButtonGroup(Modifier.fillMaxWidth(), content = content)

@Composable
private fun Waiting(text: String) = Column(Modifier.fillMaxWidth().padding(top = 69.dp), Arrangement.spacedBy(100.dp), Alignment.CenterHorizontally) {
    FtLoader()
    Paragraph(text, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
}

@Composable
private fun Expiry(state: PairingState) {
    val time = state.expires ?: return
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
        FtLoader(LoaderSize.Inline)
        Text(t("$SYNC.Pairing Expires", "time" to time), color = Otx.colors.textSecondary, style = Otx.type.plain)
    }
}

@Composable
private fun ComparedCode(title: String, code: String, hint: String) = Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
    Paragraph(title, weight = FontWeight.SemiBold)
    DialogCode(code, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
    Paragraph(hint)
}

/** A code to compare or to type on another device. */
@Composable
internal fun DialogCode(code: String, modifier: Modifier = Modifier) {
    val size = (Otx.window.width.value / 10).coerceIn(32f, 48f).sp
    Text(code, modifier.fillMaxWidth(), textAlign = TextAlign.Center, style = Otx.type.plain.copy(fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, fontSize = size, lineHeight = size * 1.17f, letterSpacing = 0.15.em))
}

@Composable
internal fun Paragraph(text: String, modifier: Modifier = Modifier, weight: FontWeight = FontWeight.Normal) =
    Text(text, modifier.fillMaxWidth(), textAlign = TextAlign.Center, style = Otx.type.plain.copy(fontWeight = weight))

/** A field in the middle of a dialog, which keeps a little more distance from what follows than text does. */
@Composable
internal fun DialogField(field: @Composable () -> Unit) = CenteredField(Modifier.padding(bottom = 4.dp), width = 512.dp, field = field)

/** A code for the other device to scan, or to copy where it has no camera. */
@Composable
private fun ColumnScope.SharedCode(state: PairingState, description: String, scanHint: String, textHint: String) {
    val scope = LocalSettingsScope.current
    val context = LocalContext.current
    var asText by remember { mutableStateOf(false) }
    val qr = state.qr
    if (asText || qr == null) {
        DialogField {
            FtTextField(
                state.code.orEmpty(), {}, t("$SYNC.Pairing Code"), icon = "key", readOnly = true, selectsOnFocus = true,
                action = FieldAction("copy", t("Copy")) {
                    context.copyText(t("$SYNC.Pairing Code"), state.code.orEmpty(), secret = true)
                    scope.overlays.toast(t("$SYNC.Pairing Code"), "copy")
                },
            )
        }
        Paragraph(textHint)
    } else {
        // Always dark on light with a margin, as scanners expect it.
        Canvas(Modifier.widthIn(max = 288.dp).fillMaxWidth().aspectRatio(1f).align(Alignment.CenterHorizontally).background(Color.White).padding(16.dp).semantics { contentDescription = description }) {
            val module = size.width / qr.size
            for (row in 0 until qr.size) {
                var column = 0
                while (column < qr.size) {
                    val start = column
                    while (column < qr.size && qr.modules[row * qr.size + column] == '1') column++
                    // Runs of modules in one piece leave no gaps between them.
                    if (column > start) drawRect(Color.Black, Offset(start * module, row * module), Size((column - start) * module, module + 0.5f)) else column++
                }
            }
        }
        Paragraph(scanHint)
    }
    PairingButtons { FtButton(t(if (asText) "$SYNC.Show QR Code" else "$SYNC.Use Text Pairing Code"), { asText = !asText }, icon = if (asText) "qrcode" else "keyboard") }
}

@Composable
private fun ScanStep(hint: String, onScan: (String) -> Unit, onType: (error: String) -> Unit, more: @Composable () -> Unit) {
    Paragraph(hint)
    QrScanner(onScan) { onType(t("$SYNC.Camera Unavailable")) }
    CenteredText(t("$SYNC.Waiting For Pairing Code"))
    PairingButtons {
        FtButton(t("$SYNC.Enter Pairing Code"), { onType("") }, icon = "keyboard")
        more()
    }
}

@Composable
private fun TypeStep(hint: String, example: String, code: String, onChange: (String) -> Unit, error: String, onCheck: () -> Unit, onScan: () -> Unit, more: @Composable () -> Unit) {
    Paragraph(hint)
    DialogField { FtTextField(code, onChange, t("$SYNC.Pairing Code"), icon = "key", placeholder = t("Form Inputs.Example", "example" to example), minLines = 3, maxLength = CODE_LENGTH, keyboardOptions = KeyboardOptions(autoCorrectEnabled = false), focusRequester = rememberFieldFocus()) }
    ErrorText(error)
    PairingButtons {
        FtButton(t("$SYNC.Check Pairing Code"), onCheck, icon = "check", tone = Tone.Primary, enabled = code.isNotBlank())
        FtButton(t("$SYNC.Scan QR Code"), onScan, icon = "qrcode")
        more()
    }
}
