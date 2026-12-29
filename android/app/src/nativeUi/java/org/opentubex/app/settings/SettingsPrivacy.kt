package org.opentubex.app.settings

import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import org.opentubex.app.SettingsSystem
import org.opentubex.app.core.Core
import org.opentubex.app.core.t
import org.opentubex.app.design.*

@Serializable
private class RetentionInput(val id: String, val days: String)

/** How many days entries are kept. It only takes effect with the button, as it deletes older ones right away. */
@Composable
internal fun RetentionRow(row: SettingsRow) {
    val actions = LocalSettingsScope.current.actions
    val saved = rememberValue(row.settingId).value.text
    var days by remember(saved) { mutableStateOf(saved) }
    fun save() = actions.run { Core.call<RetentionInput, Boolean>("settings.saveRetention", RetentionInput(row.id, days)) }
    CenteredField(Modifier.padding(vertical = 10.dp), 240.dp, after = { RowMarksOnly(row) }) {
        FtTextField(
            days, { typed -> days = typed.filter(Char::isDigit) }, row.label(), Modifier.changedMark(rememberMarks(row).isChanged), placeholder = row.placeholderKey?.let { t(it) }, icon = row.icon, onSubmit = ::save, maxLength = 6,
            action = FieldAction("check", t("Color Picker.Apply Color"), onClick = ::save), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        )
    }
}

// --- The password of the settings

/** Sets a password that the settings ask for. It has to be typed twice. */
@Composable
internal fun NewPasswordRow(row: SettingsRow) {
    val actions = LocalSettingsScope.current.actions
    var password by remember { mutableStateOf("") }
    var repeated by remember { mutableStateOf("") }
    val mismatch = repeated.isNotEmpty() && repeated != password
    val ready = password.isNotEmpty() && password == repeated
    fun save() {
        if (!ready) return
        actions.run {
            if (Core.call<PasswordInput, Boolean>("settings.setPassword", PasswordInput(password))) {
                password = ""
                repeated = ""
            }
        }
    }
    val block = 8.dp * Otx.density
    Column(Modifier.fillMaxWidth().wrapContentWidth().widthIn(max = 316.dp).padding(top = 10.dp + block, bottom = 5.dp + block), Arrangement.spacedBy(20.dp), Alignment.CenterHorizontally) {
        FtTextField(password, { password = it }, row.label(), Modifier.outlineBounds(), icon = "lock", placeholder = t("Form Inputs.Choose Password Hint"), supportingText = t("Settings.Password Settings.Set Password To Prevent Access"), password = true)
        FtTextField(
            repeated, { repeated = it }, t("Settings.Password Settings.Confirm Password"), Modifier.outlineBounds(), icon = "lock", placeholder = t("Form Inputs.Confirm Password Hint"),
            supportingText = if (mismatch) t("Settings.Password Settings.Passwords Do Not Match") else null, isError = mismatch, password = true, onSubmit = ::save,
        )
        FtButton(t("Settings.Password Settings.Set Password"), ::save, icon = "key", tone = Tone.Primary, enabled = ready)
    }
}

internal suspend fun removePassword() {
    Core.call<PasswordInput, Boolean>("settings.setPassword", PasswordInput(""))
}

// --- App lock

/** The lock is kept on this device and not among the settings, as it has to hold before they load. */
private object AppLockState {
    var isEnabled by mutableStateOf(false)
    var timeout by mutableStateOf(0)

    fun read(state: SettingsSystem.LockState) {
        isEnabled = state.isEnabled
        timeout = state.timeoutSeconds
    }
}

@Composable
internal fun AppLockRow(row: SettingsRow) {
    val overlays = LocalSettingsScope.current.overlays
    val context = LocalContext.current
    val activity = LocalActivity.current
    remember(context) { AppLockState.read(SettingsSystem.lockState(context)) }
    SwitchRow(row, AppLockState.isEnabled, activity != null) { locks ->
        if (locks && !SettingsSystem.lockState(context).isSupported) {
            overlays.toast(t("App Lock.Unavailable"), "circle-exclamation")
        } else {
            SettingsSystem.setLock(activity!!, locks)
            AppLockState.read(SettingsSystem.lockState(context))
        }
    }
}

@Composable
internal fun AppLockTimeoutRow(row: SettingsRow) {
    val context = LocalContext.current
    remember(context) { AppLockState.read(SettingsSystem.lockState(context)) }
    RowFrame(row, marks = null, control = { modifier ->
        FtSelect(
            row.label(), row.options.map { SelectOption(it.value.text.toInt(), it.name()) }, AppLockState.timeout,
            { seconds -> SettingsSystem.setLockTimeout(context, seconds); AppLockState.read(SettingsSystem.lockState(context)) }, modifier, showsLabel = false, enabled = AppLockState.isEnabled,
        )
    })
}
