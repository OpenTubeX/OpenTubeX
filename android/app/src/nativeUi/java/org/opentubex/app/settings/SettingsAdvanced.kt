package org.opentubex.app.settings

import android.app.Activity
import android.content.Context
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonPrimitive
import org.opentubex.app.SettingsSystem
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.*

// --- Invidious

@Immutable
@Serializable
private class InvidiousState(
    val instance: String = "",
    val defaultInstance: String = "",
    val instances: List<String> = emptyList(),
    val username: String = "",
    val hasPassword: Boolean = false,
)

@Serializable
private class InstanceInput(val address: String)

@Serializable
private class CredentialsInput(val username: String? = null, val password: String? = null)

@Serializable
private data class PasswordId(val id: String)

@Composable
private fun rememberInvidious() = rememberSlice<InvidiousState>("settings.invidious").value ?: InvidiousState()

/** The instance in use. An address with a name and password in it also sets those. */
@Composable
internal fun InvidiousInstanceRow(row: SettingsRow) {
    val actions = LocalSettingsScope.current.actions
    val state = rememberInvidious()
    var picks by remember { mutableStateOf(false) }
    fun use(address: String) = actions.run { tell("settings.useInvidiousInstance", InstanceInput(address)) }
    CenteredField(Modifier.fieldRoom(), inset = row.fieldInset(), after = { RowMarksOnly(row) }) {
        // An empty field picks an instance at random.
        CommitField(
            state.instance, row.label(), keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Uri), placeholder = row.placeholder, icon = row.icon,
            action = if (state.instances.isEmpty()) null else FieldAction("angle-down", t("Search Bar.Use Suggestion")) { picks = true },
        ) { if (it.trim() != state.instance) use(it) }
    }
    if (picks) FtOptionsSheet(row.label(), state.instances.map { SelectOption(it, it.removePrefix("https://")) }, state.instance, { use(it) }, { picks = false })
}

@Composable
internal fun InvidiousUserRow(row: SettingsRow) {
    val actions = LocalSettingsScope.current.actions
    val state = rememberInvidious()
    CenteredField(Modifier.fieldRoom(row.id in FOLLOWING_FIELDS), inset = row.fieldInset(), after = { row.tooltip()?.let { FtHelp(it) } }) {
        CommitField(state.username, row.label(), keyboardOptions = KeyboardOptions(autoCorrectEnabled = false), placeholder = row.placeholderKey?.let { t(it) }, icon = row.icon) {
            if (it != state.username) actions.run { tell("settings.saveInvidiousCredentials", CredentialsInput(username = it)) }
        }
    }
}

@Composable
internal fun InvidiousPasswordRow(row: SettingsRow) {
    val state = rememberInvidious()
    StoredPasswordField(row, "invidious", state.instance) { tell("settings.saveInvidiousCredentials", CredentialsInput(password = it)) }
}

/** A password that was saved before, which the eye button can show again. */
@Composable
internal fun StoredPasswordRow(row: SettingsRow) {
    val actions = LocalSettingsScope.current.actions
    StoredPasswordField(row, row.settingId!!, "") { actions.saveText(row, it) }
}

/** @param owner what the password belongs to, with which it is read again */
@Composable
private fun StoredPasswordField(row: SettingsRow, id: String, owner: String, onSave: suspend (String) -> Unit) {
    val actions = LocalSettingsScope.current.actions
    var saved by remember(owner) { mutableStateOf<String?>(null) }
    // What the core has. While it saves another one, [saved] is that one already.
    val confirmed = remember(owner) { object { var password: String? = null } }
    var typed by remember(owner) { mutableStateOf<String?>(null) }
    LaunchedEffect(owner) {
        try {
            confirmed.password = untilAnswered { Core.call<PasswordId, String>("settings.readPassword", PasswordId(id)) }
            saved = confirmed.password
        } catch (error: CoreException) {
            // An empty field can still take a new one.
        }
    }
    val pending = remember { object { var password: String? = null } }
    pending.password = typed.takeIf { it != saved }
    // Saved once it is complete, as every save signs in anew.
    fun save() {
        val password = pending.password ?: return
        pending.password = null
        saved = password
        // One that was not saved is pending again.
        actions.run({ if (saved == password) saved = confirmed.password }) {
            onSave(password)
            confirmed.password = password
        }
    }
    DisposableEffect(owner) { onDispose { save() } }
    val interactions = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
    LaunchedEffect(interactions, owner) { interactions.interactions.collect { if (it is androidx.compose.foundation.interaction.FocusInteraction.Unfocus) save() } }
    // The link that follows the password of an instance brings its own room.
    val room = if (row.id == "invidiousInstancePassword") Modifier.padding(top = (10.dp - 8.dp * Otx.density).coerceAtLeast(0.dp)) else Modifier.fieldRoom(row.id in FOLLOWING_FIELDS)
    CenteredField(room, inset = row.fieldInset()) {
        FtTextField(
            typed ?: saved.orEmpty(), { typed = it }, row.label(), placeholder = row.placeholderKey?.let { t(it) }, icon = row.icon, password = true,
            onSubmit = ::save, interactions = interactions,
        )
    }
}

@Composable
internal fun DefaultInstanceText() {
    val default = rememberInvidious().defaultInstance
    val texts = if (default.isEmpty()) listOf(t("Settings.General Settings.No default instance has been set"), t("Settings.General Settings.Current instance will be randomized on startup"))
    else listOf(t("Settings.General Settings.The currently set default instance is {instance}", "instance" to default))
    Column(Modifier.fillMaxWidth().padding(top = 1.dp, bottom = 16.dp), Arrangement.spacedBy(16.dp)) {
        for (text in texts) Text(text, Modifier.fillMaxWidth(), textAlign = TextAlign.Center, style = Otx.type.plain)
    }
}

/** The address that dislikes come from, with the known servers to pick from. */
@Composable
internal fun DislikeServerRow(row: SettingsRow) {
    val actions = LocalSettingsScope.current.actions
    val focus = LocalFocusManager.current
    val inputMode = LocalInputModeManager.current
    val servers = rememberCall<NoInput, List<String>>("settings.dislikeInstances", NoInput).value.orEmpty()
    val enabled = !rememberDisabled(row.id).value
    var picks by remember { mutableStateOf(false) }
    // The field shows a value that it did not save itself only without the focus, which it keeps after a tap elsewhere.
    SettingField(row, enabled, action = FieldAction("angle-down", t("Search Bar.Use Suggestion"), enabled) { if (inputMode.inputMode == InputMode.Touch) focus.clearFocus(); picks = true })
    if (picks) FtOptionsSheet(row.label(), servers.map { SelectOption(it, it.removePrefix("https://")) }, rememberValue(row.settingId).value.text, { actions.change(row, JsonPrimitive(it)) }, { picks = false })
}

// --- Yattee and the proxy

@Serializable
private class TestResult(val ok: Boolean, val text: String)

@Composable
internal fun YatteeTestRow(row: SettingsRow) {
    val actions = LocalSettingsScope.current.actions
    var result by remember { mutableStateOf<TestResult?>(null) }
    var isTesting by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
        FtButton(row.label(), {
            isTesting = true
            result = null
            actions.run({ isTesting = false }) {
                result = Core.call<TestResult>("settings.testYattee")
                isTesting = false
            }
        }, icon = row.icon, enabled = !isTesting)
        if (isTesting) FtLoader(LoaderSize.Inline)
        result?.let { Text(it.text, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, if (it.ok) Otx.colors.text else Otx.colors.errorText, textAlign = TextAlign.Center, style = Otx.type.supporting) }
    }
}

@Composable
internal fun ProxyTestHint(row: SettingsRow) {
    val address = rememberCall<NoInput, String>("settings.proxyTestAddress", NoInput).value ?: return
    Hint("${row.label()} $address")
}

@Immutable
@Serializable
private class ProxyInfo(val ip: String? = null, val country: String? = null, val region: String? = null, val city: String? = null)

@Composable
internal fun ProxyTestRow(row: SettingsRow) {
    val actions = LocalSettingsScope.current.actions
    var info by remember { mutableStateOf<ProxyInfo?>(null) }
    var isTesting by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
        FtButton(row.label(), {
            isTesting = true
            info = null
            actions.run({ isTesting = false }) {
                info = Core.call<ProxyInfo?>("settings.testProxy")
                isTesting = false
            }
        }, icon = row.icon, enabled = !isTesting)
        if (isTesting) FtLoader(LoaderSize.Inline)
        val shown = info ?: return@Column
        Column(Modifier.semantics { liveRegion = LiveRegionMode.Polite }, horizontalAlignment = Alignment.CenterHorizontally) {
            Text(t("Settings.Proxy Settings.Your Info"), style = Otx.type.rowTitle)
            for ((label, value) in listOf("Ip" to shown.ip, "Country" to shown.country, "Region" to shown.region, "City" to shown.city)) {
                if (!value.isNullOrEmpty()) Text(t("Display Label", "label" to t("Settings.Proxy Settings.$label"), "value" to value), style = Otx.type.supporting)
            }
        }
    }
}

// --- yt-dlp

@Immutable
@Serializable
private class ExternalTools(
    val checked: Boolean = false,
    val ytDlp: ToolStatus = ToolStatus(),
    val ytDlpNotice: String = "",
    val ytDlpAvailable: Boolean = false,
    val ffmpeg: List<ToolStatus> = emptyList(),
    val updating: Boolean = false,
    /** From 0 to 100, or null while it is not known. */
    val progress: Float? = null,
)

@Immutable
@Serializable
private class ToolStatus(val warning: Boolean = false, val text: String = "")

@Composable
private fun rememberTools() = rememberSlice<ExternalTools>("settings.externalTools").value ?: ExternalTools()

@Composable
internal fun ToolStatusRow(row: SettingsRow) {
    val tools = rememberTools()
    LaunchedEffect(Unit) { Core.launch("settings.checkTools", NoInput) }
    Column(Modifier.widthIn(max = TOOL_WIDTH).fillMaxWidth().padding(start = 14.dp, top = 20.dp, end = 14.dp, bottom = 10.dp), Arrangement.spacedBy(4.dp), Alignment.CenterHorizontally) {
        val style = Otx.type.plain.copy(lineBreak = LineBreak.Heading)
        for (status in if (row.id == "ytDlpStatus") listOf(tools.ytDlp) else tools.ffmpeg) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (status.warning) FtIcon("triangle-exclamation", null, Modifier.size(21.6.dp), Otx.colors.errorText)
                Text(status.text, Modifier.weight(1f, fill = false), textAlign = TextAlign.Center, style = style)
            }
        }
        if (row.id == "ytDlpStatus" && tools.ytDlpNotice.isNotEmpty()) Text(tools.ytDlpNotice, textAlign = TextAlign.Center, style = style)
    }
}

@Composable
internal fun UpdateYtDlpRow(row: SettingsRow) {
    val actions = LocalSettingsScope.current.actions
    val tools = rememberTools()
    Column(Modifier.widthIn(max = TOOL_WIDTH).fillMaxWidth().padding(bottom = 5.dp), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
        val label = if (tools.updating) "Downloading yt-dlp" else if (!tools.checked) "Checking yt-dlp" else if (tools.ytDlpAvailable) "Update yt-dlp" else "Download yt-dlp"
        FtButton(t("Settings.External Software Settings.$label"), { actions.run { tell("settings.updateYtDlp") } }, icon = row.icon, variant = ButtonVariant.Outlined, enabled = tools.checked && !tools.updating)
        val progress = tools.progress
        if (tools.updating) FtLinearProgress(if (progress == null) null else ({ progress / 100 }), Modifier.fillMaxWidth())
    }
}

/** The cookies that the user exported from a browser. They are copied, as yt-dlp can't read the picked file itself. */
@Composable
internal fun CookieFileRow(row: SettingsRow) {
    val scope = LocalSettingsScope.current
    val context = LocalContext.current
    PathField(row, clearLabel = t("Search Bar.Clear Input")) {
        val file = scope.files.open("text/plain", "application/octet-stream") ?: return@PathField
        val path = withContext(Dispatchers.IO) { SettingsSystem.importCookies(context, android.net.Uri.parse(file.uri)) }
        scope.actions.change(row, JsonPrimitive(path))
    }
}

@Serializable
private class SessionInput(val path: String)

/** Lets the user sign in to YouTube on a page of its own, whose cookies yt-dlp then uses. */
@Composable
internal fun YouTubeSessionRow(row: SettingsRow) {
    val scope = LocalSettingsScope.current
    val context = LocalContext.current
    Row(Modifier.fillMaxWidth().padding(top = 18.dp, bottom = 15.dp), Arrangement.Center) {
        FtButton(row.label(), { scope.actions.run { scope.createYouTubeSession(context) } }, icon = row.icon)
    }
}

private suspend fun SettingsScope.createYouTubeSession(context: Context) {
    val keys = "Settings.External Software Settings"
    val intent = SettingsSystem.youTubeSession(context, t("User Playlists.AddVideoPrompt.Save"), t("$keys.YouTube session hint"), t("$keys.YouTube session failed"))
    val result = files.ask(ActivityResultContracts.StartActivityForResult(), intent)
    val path = result.data?.getStringExtra("path")
    if (result.resultCode == Activity.RESULT_OK && !path.isNullOrEmpty()) tell("settings.useYouTubeSession", SessionInput(path))
}
