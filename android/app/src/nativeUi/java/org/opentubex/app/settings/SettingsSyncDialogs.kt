package org.opentubex.app.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.*

private const val SYNC = "Settings.Sync Settings"
private const val MIN_PASSWORD_LENGTH = 8
private const val CONFIRMED_WORDS = 3

@Serializable
internal class PassphraseInput(val passphrase: String, val password: String)

@Serializable
private class PasswordChange(val current: String, val next: String)

@Serializable
private class DeletionChoice(val choice: String)

@Composable
internal fun SyncDialogs(sync: SyncState, form: SyncForm) {
    val scope = LocalSettingsScope.current
    val close = { form.dialog = null }
    when (val dialog = form.dialog) {
        SyncDialog.RegisterWithPassword, SyncDialog.RegisterWithBrowser -> RecoveryPhraseDialog(form, close) { passphrase ->
            form.recoveryPassphrase = passphrase
            scope.signIn(form, withBrowser = dialog == SyncDialog.RegisterWithBrowser, passphrase)
        }
        SyncDialog.ChangePassword -> ChangePasswordDialog(close)
        SyncDialog.DeleteAccount -> DeleteAccountDialog(sync, close)
        SyncDialog.Receive -> ReceivePairingDialog(form.url, canCreate = form.server?.pairs == true, close)
        SyncDialog.Approve -> ApprovePairingDialog(close)
        null -> {}
    }
    if (sync.deletion != null) DataLossDialog(sync.deletion)
}

/** The words that encrypt a new account's data. A few of them have to be typed to prove that they were saved. */
@Composable
private fun RecoveryPhraseDialog(form: SyncForm, onClosed: () -> Unit, onDone: (String) -> Unit) {
    val scope = LocalSettingsScope.current
    val context = LocalContext.current
    val words = rememberCall<NoInput, List<String>>("settings.recoveryPhrase", NoInput).value.orEmpty()
    var step by remember { mutableStateOf("save") }
    val asked = remember(words) { words.indices.shuffled().take(CONFIRMED_WORDS).sorted() }
    var answers by remember(asked) { mutableStateOf(List(CONFIRMED_WORDS) { "" }) }
    var mismatch by remember { mutableStateOf(false) }
    var custom by remember { mutableStateOf("") }
    var customError by remember { mutableStateOf("") }
    val action = if (form.dialog == SyncDialog.RegisterWithBrowser) t("$SYNC.Register with Single Sign-On") else t("$SYNC.Register")

    fun finish(passphrase: String, close: () -> Unit) {
        close()
        onDone(passphrase)
    }
    fun confirm(close: () -> Unit) {
        if (asked.withIndex().all { (index, position) -> answers[index].trim().lowercase() == words[position] }) finish(words.joinToString(" "), close) else mismatch = true
    }
    fun useCustom(close: () -> Unit) = scope.actions.run {
        try {
            tell("settings.checkSyncPassphrase", PassphraseInput(custom, form.password))
            finish(custom, close)
        } catch (error: CoreException) {
            customError = error.message.orEmpty()
        }
    }
    val title = when (step) { "save" -> "Save Your Recovery Phrase"; "confirm" -> "Confirm Your Recovery Phrase"; else -> "Choose a Custom Passphrase" }
    FormDialog(t("$SYNC.$title"), onClosed, 800.dp, bottom = when (step) { "save" -> 6.dp; "confirm" -> 26.dp; else -> 10.dp }, buttons = { close ->
        when (step) {
            // What to do with the phrase, above the ways on.
            "save" -> Column(Modifier.padding(horizontal = 5.dp), Arrangement.spacedBy(10.dp), Alignment.CenterHorizontally) {
                FtButtonGroup(gap = 10.dp, margin = 0.dp) {
                    FtButton(t("$SYNC.Copy Recovery Phrase"), {
                        context.copyText(t("$SYNC.Privacy Passphrase"), words.joinToString(" "), secret = true)
                        scope.overlays.toast(t("$SYNC.Recovery Phrase Copied"), "copy")
                    }, icon = "copy")
                    FtButton(t("$SYNC.Use Custom Passphrase"), { step = "custom" }, icon = "key")
                }
                FtButtonGroup(gap = 10.dp, margin = 0.dp) {
                    FtButton(t("Cancel"), close, icon = "xmark")
                    FtButton(t("Tutorial.Next"), { step = "confirm" }, icon = "arrow-right", tone = Tone.Primary, enabled = words.isNotEmpty())
                }
            }
            "confirm" -> {
                FtButton(t("Back"), { step = "save" }, icon = "arrow-left")
                FtButton(action, { confirm(close) }, icon = "user-plus", tone = Tone.Primary, enabled = answers.all { it.isNotBlank() })
            }
            else -> {
                FtButton(t("$SYNC.Use Generated Phrase"), { step = "save" }, icon = "list-ol")
                FtButton(action, { useCustom(close) }, icon = "user-plus", tone = Tone.Primary, enabled = custom.isNotEmpty())
            }
        }
    }) {
        when (step) {
            "save" -> {
                Text(t("$SYNC.Recovery Phrase Warning"), style = Otx.type.plain)
                val columns = if (Otx.window.width <= 600.dp) 2 else 4
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (row in words.withIndex().chunked(columns)) Row(Modifier.padding(end = 18.dp)) {
                        // The numbers line up at their ends.
                        for ((index, word) in row) Text("${index + 1}. ".padStart(4) + word, Modifier.weight(1f), style = Otx.type.plain.copy(fontFamily = FontFamily.Monospace, fontSize = 17.6.sp))
                    }
                }
            }
            "confirm" -> {
                Text(t("$SYNC.Confirm Recovery Phrase Description"), style = Otx.type.plain)
                val first = rememberFieldFocus()
                BoxWithConstraints {
                    val columns = ((maxWidth + 16.dp) / 176.dp).toInt().coerceIn(1, CONFIRMED_WORDS)
                    // A little less than its share, which rounding could exceed.
                    val width = (maxWidth - 16.dp * (columns - 1)) / columns - 0.5.dp
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalArrangement = Arrangement.spacedBy(28.dp), maxItemsInEachRow = columns) {
                        asked.forEachIndexed { index, position ->
                            FtTextField(
                                answers[index], { typed -> answers = answers.toMutableList().apply { set(index, typed) }; mismatch = false }, t("$SYNC.Recovery Phrase Word", "number" to position + 1), Modifier.width(width).outlineBounds(),
                                isError = mismatch, keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, capitalization = KeyboardCapitalization.None), focusRequester = first.takeIf { index == 0 },
                            )
                        }
                    }
                }
                if (mismatch) ErrorText(t("$SYNC.Recovery Phrase Mismatch"))
            }
            else -> {
                Text(t("$SYNC.Privacy Passphrase Hint"), style = Otx.type.plain)
                CenteredField {
                    FtTextField(
                        custom, { custom = it; customError = "" }, t("$SYNC.Privacy Passphrase"), placeholder = t("Form Inputs.Encryption Passphrase Hint"), password = true,
                        supportingText = customError.ifEmpty { null }, isError = customError.isNotEmpty(), focusRequester = rememberFieldFocus(),
                    )
                }
            }
        }
    }
}

@Composable
private fun ChangePasswordDialog(onClosed: () -> Unit) {
    val actions = LocalSettingsScope.current.actions
    var current by remember { mutableStateOf("") }
    var next by remember { mutableStateOf("") }
    var repeated by remember { mutableStateOf("") }
    var error by remember { mutableStateOf("") }
    var isBusy by remember { mutableStateOf(false) }
    fun save(close: () -> Unit) {
        error = when {
            current.isEmpty() || next.isEmpty() || repeated.isEmpty() -> t("$SYNC.All Password Fields Required")
            next.length < MIN_PASSWORD_LENGTH -> t("$SYNC.New Password Too Short")
            next != repeated -> t("$SYNC.New Passwords Do Not Match")
            else -> ""
        }
        if (error.isNotEmpty()) return
        isBusy = true
        actions.run({ isBusy = false }) {
            try {
                Core.call<PasswordChange, Boolean>("settings.changeSyncPassword", PasswordChange(current, next))
                close()
            } catch (failure: CoreException) {
                error = failure.message.orEmpty()
            }
            isBusy = false
        }
    }
    FormDialog(t("$SYNC.Change Password"), onClosed, 800.dp, bottom = 22.dp, buttons = { close ->
        FtButton(t("$SYNC.Save New Password"), { save(close) }, icon = "floppy-disk", tone = Tone.Primary, enabled = !isBusy)
        FtButton(t("Cancel"), close, icon = "xmark", enabled = !isBusy)
    }) {
        Column {
            Paragraph(t("$SYNC.Change Password Warning"), Modifier.padding(bottom = 12.dp))
            Column(verticalArrangement = Arrangement.spacedBy(32.dp)) {
                PasswordField(current, { current = it }, "Current Password", "Enter Password Hint", enabled = !isBusy)
                PasswordField(next, { next = it }, "New Password", "Choose Password Hint", enabled = !isBusy)
                PasswordField(repeated, { repeated = it }, "Confirm New Password", "Confirm Password Hint", enabled = !isBusy)
                ErrorText(error)
            }
        }
    }
}

@Composable
private fun PasswordField(value: String, onChange: (String) -> Unit, label: String, hint: String, enabled: Boolean) = CenteredField(width = 512.dp) {
    FtTextField(value, onChange, t("$SYNC.$label"), icon = "lock", placeholder = t("Form Inputs.$hint"), enabled = enabled, password = true)
}

@Composable
private fun DeleteAccountDialog(sync: SyncState, onClosed: () -> Unit) {
    val actions = LocalSettingsScope.current.actions
    var password by remember { mutableStateOf("") }
    var error by remember { mutableStateOf("") }
    var isBusy by remember { mutableStateOf(false) }
    val isWaiting = sync.oidcPending == "delete"
    LaunchedEffect(Unit) { actions.run { tell("settings.askToDeleteSyncAccount") } }
    fun delete(close: () -> Unit) {
        if (!sync.usesOidc && password.isEmpty()) {
            error = t("$SYNC.Password Required")
            return
        }
        isBusy = true
        error = ""
        actions.run({ isBusy = false }) {
            try {
                if (Core.call<PasswordInput, Boolean>("settings.deleteSyncAccount", PasswordInput(password))) close()
            } catch (failure: CoreException) {
                error = failure.message.orEmpty()
            }
            isBusy = false
        }
    }
    FormDialog(t("$SYNC.Delete Account Confirmation"), { if (isWaiting) actions.run { tell("settings.cancelSyncBrowser") }; onClosed() }, 800.dp, bottom = 10.dp, buttons = { close ->
        FtButton(t("$SYNC.Confirm Delete Account"), { delete(close) }, icon = "trash", tone = Tone.Destructive, enabled = !isBusy)
        FtButton(t("Cancel"), close, icon = "xmark")
    }) {
        Paragraph(t("$SYNC.Delete Account Warning"))
        if (sync.usesOidc) {
            Paragraph(t(if (isWaiting) "$SYNC.Continue in Browser" else "$SYNC.Delete Single Sign-On Account Hint"))
        } else CenteredField(width = 512.dp) {
            FtTextField(password, { password = it; error = "" }, t("Settings.Password Dialog.Password"), icon = "lock", placeholder = t("Form Inputs.Enter Password Hint"), enabled = !isBusy, password = true)
        }
        ErrorText(error)
    }
}

/** A sync that would delete many items stops until the user has looked at them. */
@Composable
private fun DataLossDialog(deletion: SyncDeletion) {
    val actions = LocalSettingsScope.current.actions
    var decided by remember { mutableStateOf(false) }
    fun decide(choice: String, close: () -> Unit) {
        decided = true
        close()
        actions.run { tell("settings.resolveSyncDeletion", DeletionChoice(choice)) }
    }
    FormDialog(t("$SYNC.Data Loss Confirmation"), { if (!decided) actions.run { tell("settings.dismissSyncDeletion") } }, 800.dp, buttons = { close ->
        FtButton(t("$SYNC.Keep Deleted Items"), { decide("keep", close) }, icon = "arrow-rotate-left", tone = Tone.Primary)
        FtButton(t("$SYNC.Confirm Data Loss"), { decide("delete", close) }, icon = "trash", tone = Tone.Destructive)
        FtButton(t("Cancel"), close, icon = "xmark")
    }) {
        Paragraph(t("$SYNC.Data Loss Warning", "deleted" to deletion.deleted, "previous" to deletion.previous, "collection" to deletion.collection))
        for (item in deletion.items) Row {
            val style = Otx.type.plain.copy(lineHeight = 24.sp)
            Text("•", Modifier.width(24.dp), textAlign = TextAlign.Center, style = style)
            Column {
                Text(item.name, style = style)
                if (item.name != item.id) Text(item.id, color = Otx.colors.textSecondary, style = style.copy(fontSize = 13.3.sp, lineHeight = 20.sp))
            }
        }
    }
    LaunchedEffect(deletion) { decided = false }
}
