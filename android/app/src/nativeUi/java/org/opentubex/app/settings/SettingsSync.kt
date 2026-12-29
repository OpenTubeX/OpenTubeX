package org.opentubex.app.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonPrimitive
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.*

private const val SYNC = "Settings.Sync Settings"

@Immutable
@Serializable
internal class SyncState(
    val enabled: Boolean = false,
    val connected: Boolean = false,
    val serverUrl: String = "",
    val username: String = "",
    val usesOidc: Boolean = false,
    /** Tells accounts apart, also those of single sign-on. */
    val account: String = "",
    /** What waits for the browser: `login` or `delete`. */
    val oidcPending: String? = null,
    val resumable: SavedAccount? = null,
    val busy: Boolean = false,
    val progress: SyncProgress? = null,
    val error: String = "",
    val isPrivate: Boolean = false,
    val isLegacy: Boolean = false,
    val canPair: Boolean = false,
    val paused: Boolean = false,
    val lastSync: String = "",
    val lacksHistory: Boolean = false,
    val lacksSeparateProfiles: Boolean = false,
    val hasActivity: Boolean = false,
    val deletion: SyncDeletion? = null,
)

@Immutable
@Serializable
internal class SavedAccount(val serverUrl: String, val username: String)

@Immutable
@Serializable
internal class SyncProgress(val label: String, val percentage: Int)

@Immutable
@Serializable
internal class SyncDeletion(val deleted: Int, val previous: Int, val collection: String, val items: List<DeletedItem> = emptyList())

@Immutable
@Serializable
internal class DeletedItem(val id: String, val name: String)

/** What a server offers, or why it can't be used. */
@Immutable
@Serializable
internal class SyncServer(
    val url: String,
    val isPrivate: Boolean = false,
    val pairs: Boolean = false,
    val hasSessions: Boolean = false,
    val policyUrl: String? = null,
    val oidc: SignOnProvider? = null,
)

@Immutable
@Serializable
internal class SignOnProvider(val name: String = "")

@Serializable
private class ServerInput(val url: String)

@Serializable
private class SignInInput(val mode: String, val serverUrl: String, val username: String, val password: String, val passphrase: String)

@Serializable
private class BrowserInput(val serverUrl: String, val passphrase: String)

/** What the user types to sign in. It is gone when the page closes. */
@Stable
internal class SyncForm(url: String, username: String) {
    var registers by mutableStateOf(false)
    var url by mutableStateOf(url)
    var username by mutableStateOf(username)
    var password by mutableStateOf("")
    var passphrase by mutableStateOf("")
    /** The one confirmed for a new account, so that trying a failed registration again doesn't ask for it. */
    var recoveryPassphrase by mutableStateOf("")
    var server: SyncServer? by mutableStateOf(null)
    var isChecking by mutableStateOf(false)
    /** Why the server can't be used. */
    var serverError by mutableStateOf("")
    /** Raised to check an unchanged address again. */
    var checks by mutableIntStateOf(0)
    var error by mutableStateOf("")
    var isSigningIn by mutableStateOf(false)
    /** The dialog that is open. */
    var dialog: SyncDialog? by mutableStateOf(null)

    /** The account can change without this page, such as by pairing. */
    fun follow(sync: SyncState) {
        // These ask for the password of one account, which must not reach another one.
        if (dialog == SyncDialog.ChangePassword || dialog == SyncDialog.DeleteAccount) dialog = null
        if (!sync.connected) return
        if (dialog == SyncDialog.RegisterWithPassword || dialog == SyncDialog.RegisterWithBrowser) dialog = null
        // Another server than the one typed here must not get the token of the account.
        url = sync.serverUrl
        username = sync.username
        registers = false
        clearSecrets()
    }

    fun clearSecrets() {
        password = ""
        passphrase = ""
        recoveryPassphrase = ""
    }
}

internal enum class SyncDialog { RegisterWithPassword, RegisterWithBrowser, ChangePassword, DeleteAccount, Receive, Approve }

/** The tab for syncing. What it has depends on whether this device is signed in. */
@Composable
internal fun syncItems(tab: SettingsTree.Tab): List<PageItem> {
    val states = SettingsPages.states ?: return emptyList()
    val scope = LocalSettingsScope.current
    val sync = rememberSlice<SyncState>("settings.sync").value ?: return emptyList()
    val form = remember { SyncForm(sync.serverUrl, sync.username) }
    LaunchedEffect(sync.serverUrl) { if (sync.serverUrl.isNotEmpty()) form.url = sync.serverUrl }
    LaunchedEffect(form.url, form.username) { form.recoveryPassphrase = "" }
    LaunchedEffect(sync.connected, sync.serverUrl, sync.account) { form.follow(sync) }
    // Asks the server a moment after its address stops changing.
    LaunchedEffect(form.url, sync.enabled, sync.connected, form.checks) {
        form.server = null
        form.serverError = ""
        form.error = ""
        form.isChecking = false
        if (!sync.enabled || form.url.isBlank()) return@LaunchedEffect
        form.isChecking = true
        delay(400)
        try {
            form.server = Core.call<ServerInput, SyncServer>("settings.checkSyncServer", ServerInput(form.url))
        } catch (error: CoreException) {
            if (error.isRestart) form.checks++ else form.serverError = error.message.orEmpty()
        }
        form.isChecking = false
    }
    SyncDialogs(sync, form)

    val section = tab.sections.first()
    val rows = section.rows.filter { it.id !in states.hidden }.associateBy { it.id }
    return pageItems {
        section.introKeys.forEachIndexed { index, key -> card("intro $index", "hint", divided = false) { Text(t(key), Modifier.fillMaxWidth().padding(start = 1.dp, top = 25.dp, end = 1.dp, bottom = 14.dp), Otx.colors.textSecondary, textAlign = TextAlign.Center, style = Otx.type.plain.copy(lineHeight = 22.4.sp)) } }
        rows["syncServerEnabled"]?.let { row(it) }
        if (!sync.enabled) return@pageItems
        if (!sync.connected) {
            signInItems(sync, form, rows, scope)
            return@pageItems
        }
        card("account", divided = false) { AccountStatus(sync, form) }
        rows.values.filter { it.control == "switch" && it.id != "syncServerEnabled" }.forEach { row(it) }
        card("last sync", divided = false, edges = PaddingValues(bottom = 8.dp)) {
            Column(Modifier.padding(top = 18.dp, bottom = 6.dp), Arrangement.spacedBy(14.dp)) {
                if (sync.lastSync.isNotEmpty()) CenteredText(t("$SYNC.Last synced", "date" to sync.lastSync))
                if (sync.lacksHistory) CompatibilityWarning("History not supported")
                if (!sync.isPrivate) CompatibilityWarning("Settings not supported")
                if (sync.lacksSeparateProfiles) CompatibilityWarning("Separate profiles not supported")
                AccountActions(sync, form)
                if (form.server?.pairs == false && form.server?.isPrivate == true && sync.isPrivate) CenteredText(t("$SYNC.Pairing Unavailable"))
            }
        }
        if (sync.hasActivity) syncActivityItems()
        if (sync.isPrivate && form.server?.hasSessions == true) syncDeviceItems()
    }
}

private fun PageItems.signInItems(sync: SyncState, form: SyncForm, rows: Map<String, SettingsRow>, scope: SettingsScope) = card("sign in", divided = false) {
    val server = form.server
    val waits = form.isSigningIn || sync.busy || sync.oidcPending == "login"
    val ready = server != null && !waits
    // The device still has the key of the account that the server signed out.
    val resumes = sync.resumable?.let { it.serverUrl == server?.url && it.username == form.username.trim() } == true
    val lacksPassphrase = server?.isPrivate == true && form.passphrase.isEmpty() && !resumes && !form.registers
    val hasCredentials = form.username.isNotBlank() && form.password.isNotEmpty()

    fun register(dialog: SyncDialog) {
        val withBrowser = dialog == SyncDialog.RegisterWithBrowser
        when {
            server?.isPrivate != true -> scope.signIn(form, withBrowser, "")
            form.recoveryPassphrase.isEmpty() -> form.dialog = dialog
            else -> scope.actions.run {
                try {
                    // The password may have changed since the passphrase was chosen.
                    tell("settings.checkSyncPassphrase", PassphraseInput(form.recoveryPassphrase, form.password))
                    scope.signIn(form, withBrowser, form.recoveryPassphrase)
                } catch (_: CoreException) {
                    form.recoveryPassphrase = ""
                    form.dialog = dialog
                }
            }
        }
    }
    fun submit() {
        if (!ready || !hasCredentials || lacksPassphrase) return
        if (form.registers) register(SyncDialog.RegisterWithPassword) else scope.signIn(form, withBrowser = false, form.passphrase)
    }
    Column(Modifier.fillMaxWidth().padding(top = 12.dp, bottom = 21.dp), Arrangement.spacedBy(10.dp)) {
        FtSegmentedTabs(
            listOf(Tab(false, t("$SYNC.Log In"), "right-to-bracket", !waits), Tab(true, t("$SYNC.Register"), "user-plus", !waits)), form.registers, { form.registers = it },
        )
        ServerField(form, rows["syncServerUrl"]?.suggestions.orEmpty(), enabled = !waits)
        FtTextField(form.username, { form.username = it }, t("$SYNC.Username"), icon = "circle-user", placeholder = t("Form Inputs.Example", "example" to "alex"), enabled = ready, keyboardOptions = KeyboardOptions(autoCorrectEnabled = false))
        FtTextField(form.password, { form.password = it }, t("Settings.Password Dialog.Password"), icon = "lock", placeholder = t("Form Inputs.Enter Password Hint"), enabled = ready, password = true, onSubmit = ::submit)
        val mayBePrivate = server?.isPrivate != false && form.serverError.isEmpty()
        if (!form.registers && mayBePrivate) {
            FtTextField(
                form.passphrase, { form.passphrase = it }, t("$SYNC.Privacy Passphrase"), icon = "key", placeholder = t("Form Inputs.Encryption Passphrase Hint"),
                enabled = ready, password = true, onSubmit = ::submit,
            )
        }
        Spacer(Modifier.height(8.dp))
        PolicyLink(server)
        if (!form.registers && mayBePrivate) CenteredText(t(if (resumes) "$SYNC.Saved Privacy Key Login Hint" else "$SYNC.Privacy Passphrase Login Hint"))
        if (form.registers && server?.isPrivate == true) CenteredText(t("$SYNC.Register Recovery Phrase Hint"))
        if (form.isChecking) CenteredText(t("$SYNC.Checking Server"))
        if (server?.isPrivate == false) PrivacyWarning()
        SyncProgressBar(sync, waits && sync.oidcPending == null)
        ErrorText(form.error.ifEmpty { form.serverError }.ifEmpty { sync.error })
        if (form.serverError.isNotEmpty()) FtButtonGroup(Modifier.fillMaxWidth()) { FtButton(t("$SYNC.Try Again"), { form.checks++ }, icon = "arrows-rotate") }
        if (sync.oidcPending == "login") CenteredText(t("$SYNC.Continue in Browser"))
        FtButtonGroup(Modifier.fillMaxWidth()) {
            if (sync.oidcPending == "login") {
                FtButton(t("Cancel"), { scope.actions.run { tell("settings.cancelSyncBrowser") } }, icon = "xmark")
                return@FtButtonGroup
            }
            // The code of another device names its server, so this works while the one here doesn't.
            if (!form.registers) FtButton(t("$SYNC.Pair With Existing Device"), { form.dialog = SyncDialog.Receive }, icon = "key", enabled = !waits)
            FtButton(
                t(if (form.registers) "$SYNC.Register" else "$SYNC.Log In"), ::submit, icon = if (form.registers) "user-plus" else "right-to-bracket",
                tone = Tone.Primary, enabled = ready && hasCredentials && !lacksPassphrase,
            )
            if (server?.oidc != null) {
                val action = if (form.registers) "Register" else "Log In"
                FtButton(
                    if (server.oidc.name.isEmpty()) t("$SYNC.$action with Single Sign-On") else t("$SYNC.$action with Provider", "provider" to server.oidc.name),
                    { if (form.registers) register(SyncDialog.RegisterWithBrowser) else scope.signIn(form, withBrowser = true, form.passphrase) },
                    icon = "arrow-up-right-from-square", enabled = ready && !lacksPassphrase,
                )
            }
        }
        if (!form.registers && server?.isPrivate == true && !server.pairs) CenteredText(t("$SYNC.Pairing Unavailable"))
    }
}

internal fun SettingsScope.signIn(form: SyncForm, withBrowser: Boolean, passphrase: String) {
    form.isSigningIn = true
    form.error = ""
    actions.run({ form.isSigningIn = false }) {
        try {
            val done = if (withBrowser) {
                Core.call<BrowserInput, Boolean>("settings.signInToSyncWithBrowser", BrowserInput(form.url, passphrase))
            } else {
                tell("settings.signInToSync", SignInInput(if (form.registers) "register" else "login", form.url, form.username.trim(), form.password, passphrase))
                true
            }
            if (done) form.clearSecrets()
        } catch (error: CoreException) {
            if (error.isRestart) throw error
            form.error = error.message.orEmpty()
        }
        form.isSigningIn = false
    }
}

/** The address of the server, with those of public ones. */
@Composable
private fun ServerField(form: SyncForm, suggestions: List<String>, enabled: Boolean) {
    val actions = LocalSettingsScope.current.actions
    var picks by remember { mutableStateOf(false) }
    FtTextField(
        form.url, { form.url = it }, t("$SYNC.Server URL"), icon = "link", placeholder = "https://sync.example.com", enabled = enabled, isError = form.serverError.isNotEmpty(),
        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Uri), action = FieldAction("angle-down", t("Search Bar.Use Suggestion")) { picks = true },
    )
    // A server that answered is one worth remembering.
    LaunchedEffect(form.server) { form.server?.let { server -> actions.run { tell("settings.saveSyncServer", ServerInput(server.url)) } } }
    if (picks) FtOptionsSheet(t("$SYNC.Server URL"), suggestions.map { SelectOption(it, it.removePrefix("https://")) }, form.url, { form.url = it }, { picks = false }, searchable = false)
}

@Composable
private fun PolicyLink(server: SyncServer?) {
    val url = server?.policyUrl ?: return
    Box(Modifier.fillMaxWidth().padding(bottom = 4.dp), Alignment.Center) {
        val label = t("$SYNC.Privacy Policy")
        Text(label, Modifier.settingsLink(url, label), textDecoration = TextDecoration.Underline, style = Otx.type.plain)
    }
}

@Composable
private fun PrivacyWarning() = Text(
    t("$SYNC.Enhanced Privacy Unsupported"), Modifier.fillMaxWidth(), Otx.colors.errorText, textAlign = TextAlign.Center, style = Otx.type.plain.copy(fontWeight = FontWeight.SemiBold),
)

@Composable
internal fun CenteredText(text: String, modifier: Modifier = Modifier) =
    Text(text, modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }, Otx.colors.textSecondary, textAlign = TextAlign.Center, style = Otx.type.plain)

@Composable
internal fun ErrorText(text: String) {
    if (text.isNotEmpty()) Text(text, Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive }, Otx.colors.errorText, textAlign = TextAlign.Center, style = Otx.type.plain)
}

@Composable
private fun SyncProgressBar(sync: SyncState, isWaiting: Boolean) {
    val progress = sync.progress
    if (sync.busy && progress != null) {
        Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp)) {
            Row {
                Text(progress.label, Modifier.weight(1f), style = Otx.type.supporting)
                Text(t("$SYNC.Sync progress percentage", "percentage" to progress.percentage), style = Otx.type.supporting.tabular())
            }
            FtLinearProgress({ progress.percentage / 100f }, Modifier.fillMaxWidth())
        }
    } else if (sync.busy || isWaiting) {
        FtLinearProgress(null, Modifier.fillMaxWidth())
    }
}

@Composable
private fun AccountStatus(sync: SyncState, form: SyncForm) {
    val actions = LocalSettingsScope.current.actions
    Column(Modifier.fillMaxWidth().padding(top = 28.dp, bottom = 13.dp), Arrangement.spacedBy(14.dp), Alignment.CenterHorizontally) {
        Column(Modifier.padding(bottom = 14.dp), Arrangement.spacedBy(20.dp)) {
            FtTextField(sync.serverUrl, {}, t("$SYNC.Server URL"), Modifier.outlineBounds(), icon = "link", enabled = false)
            if (!sync.usesOidc) FtTextField(sync.username, {}, t("$SYNC.Username"), Modifier.outlineBounds(), icon = "circle-user", enabled = false)
        }
        PolicyLink(form.server)
        SyncProgressBar(sync, isWaiting = false)
        ErrorText(sync.error)
        Paragraph(if (sync.usesOidc) t("$SYNC.Connected with Single Sign-On") else t("$SYNC.Connected as", "username" to sync.username))
        if (sync.isPrivate) Paragraph(t("$SYNC.Enhanced Privacy Enabled"))
        if (sync.isLegacy) PrivacyWarning()
        if (sync.paused) {
            Paragraph(t("$SYNC.Automatic Sync Paused"))
            FtButton(t("$SYNC.Review Deletions"), { actions.run { tell("settings.syncNow") } }, icon = "arrows-rotate", enabled = !sync.busy)
        }
    }
}

@Composable
private fun CompatibilityWarning(key: String) = Text(t("$SYNC.$key"), Modifier.fillMaxWidth(), Otx.colors.textSecondary, fontStyle = FontStyle.Italic, textAlign = TextAlign.Center, style = Otx.type.plain)

@Composable
private fun AccountActions(sync: SyncState, form: SyncForm) {
    val actions = LocalSettingsScope.current.actions
    val hasPassword = rememberSlice<SyncDevices>("settings.syncDevices").value?.hasPassword == true
    FtButtonGroup(Modifier.fillMaxWidth().padding(bottom = 4.dp), margin = 0.dp) {
        if (form.server?.pairs == true) FtButton(t("$SYNC.Pair Another Device"), { form.dialog = SyncDialog.Approve }, icon = "link", enabled = !sync.busy && sync.isPrivate && sync.canPair)
        FtButton(t("$SYNC.Sync Now"), { actions.run { tell("settings.syncNow") } }, icon = "arrows-rotate", enabled = !sync.busy)
        FtButton(t("$SYNC.Disconnect"), { actions.run { tell("settings.disconnectSync") } }, icon = "right-from-bracket", enabled = !sync.busy)
        if (hasPassword) FtButton(t("$SYNC.Change Password"), { form.dialog = SyncDialog.ChangePassword }, icon = "key", enabled = !sync.busy)
        FtButton(t("$SYNC.Delete Account"), { form.dialog = SyncDialog.DeleteAccount }, icon = "trash", tone = Tone.Destructive, enabled = !sync.busy)
    }
}

/** One set of tabs for all devices replaces those of the others, which the user confirms first. */
@Composable
internal fun SharedTabsRow(row: SettingsRow) {
    val scope = LocalSettingsScope.current
    val on = rememberValue(row.settingId).value.isOn
    FtSwitch(
        row.label(), on, { shares ->
            if (!shares) scope.actions.change(row, JsonPrimitive(false))
            else scope.overlays.confirm(row.label(), t("$SYNC.Shared Tabs Warning"), row.label(), "layer-group") { scope.actions.change(row, JsonPrimitive(true)) }
        },
        Modifier.padding(start = 18.dp), enabled = !rememberDisabled(row.id).value, after = { RowMarksOnly(row) },
    )
}
