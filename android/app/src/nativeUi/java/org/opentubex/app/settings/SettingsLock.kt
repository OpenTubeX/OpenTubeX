package org.opentubex.app.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.t
import org.opentubex.app.design.*

@Serializable
internal class PasswordInput(val password: String)

/** Asks for the password of the settings, each time that they open. */
@Composable
internal fun SettingsLock(onUnlock: () -> Unit) {
    val actions = LocalSettingsScope.current.actions
    var password by remember { mutableStateOf("") }
    var isWrong by remember { mutableStateOf(false) }
    var isChecking by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }

    fun check() {
        if (isChecking || password.isEmpty()) return
        isChecking = true
        actions.run({ isChecking = false }) {
            if (Core.call<PasswordInput, Boolean>("settings.checkPassword", PasswordInput(password))) onUnlock() else isWrong = true
            isChecking = false
        }
    }
    Box(Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(24.dp), Alignment.Center) {
        Column(
            Modifier.widthIn(max = 420.dp).cardBackground(Otx.shapes.largeIncreased).padding(24.dp),
            Arrangement.spacedBy(16.dp),
            Alignment.CenterHorizontally,
        ) {
            Text(t("Settings.Password Dialog.Enter Password To Unlock"), Modifier.semantics { heading() }, textAlign = TextAlign.Center, style = Otx.type.sheetTitle)
            FtTextField(
                password, { password = it; isWrong = false }, t("Settings.Password Dialog.Password"), Modifier.fillMaxWidth(), icon = "lock",
                supportingText = if (isWrong) t("Settings.Password Dialog.Incorrect Password") else null, isError = isWrong,
                password = true, onSubmit = ::check, focusRequester = focus,
            )
            FtButton(
                t(if (isChecking) "Settings.Password Dialog.Unlocking" else "Settings.Password Dialog.Unlock"), ::check,
                icon = "key", tone = Tone.Primary, enabled = !isChecking && password.isNotEmpty(),
            )
        }
    }
}
