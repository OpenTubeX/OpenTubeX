package org.opentubex.app.settings

import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.*
import org.opentubex.app.design.SelectionContainer
import org.opentubex.app.shell.PromptButton

private const val YOUTUBE = "Settings.YouTube Account Settings"

@Immutable
@Serializable
private class Accounts(
    val syncing: List<String> = emptyList(),
    val switching: Boolean = false,
    val importingHistory: Boolean = false,
    val youtube: YouTubeAccount? = null,
    val twitch: ServiceAccount? = null,
    val odysee: ServiceAccount? = null,
)

@Immutable
@Serializable
private class YouTubeAccount(
    val profiles: List<YouTubeProfile> = emptyList(),
    /** Null until the account has told. */
    val historyPaused: Boolean? = null,
    val changingHistory: Boolean = false,
)

@Immutable
@Serializable
private class YouTubeProfile(val id: String, val name: String, val handle: String = "", val thumbnail: String = "", val selected: Boolean = false)

@Immutable
@Serializable
private class ServiceAccount(val name: String, val login: String = "", val avatar: String = "")

@Serializable
private class ServiceInput(val service: String)

@Serializable
private class ProfileInput(val id: String)

@Serializable
private class PauseInput(val paused: Boolean)

@Serializable
private class PlaylistSyncEnd(val by: String, val keepPlaylists: Boolean)

@Immutable
@Serializable
private class SignInCode(val userCode: String, val verificationUrl: String, val signInUrl: String)

@Composable
private fun rememberAccounts(): Accounts = rememberSlice<Accounts>("settings.accounts").value ?: Accounts()

/** Who is signed in. A YouTube account can have several channels, of which one is used. */
@Composable
internal fun AccountRow(row: SettingsRow) {
    val actions = LocalSettingsScope.current.actions
    val accounts = rememberAccounts()
    if (row.id == "youTubeChannel") LaunchedEffect(Unit) { Core.launch("settings.refreshYouTubeProfiles", NoInput) }
    Column(Modifier.fillMaxWidth().padding(vertical = 12.dp).selectableGroup()) {
        val profiles = accounts.youtube?.profiles.orEmpty()
        when {
            row.id != "youTubeChannel" -> (if (row.id == "twitchAccount") accounts.twitch else accounts.odysee)?.let { AccountEntry(it.name, it.login, it.avatar) }
            profiles.size == 1 -> profiles.first().let { AccountEntry(it.name, it.handle, it.thumbnail) }
            else -> for (profile in profiles) {
                val interactions = remember { MutableInteractionSource() }
                Row(
                    Modifier.fillMaxWidth().clip(Otx.shapes.medium).focusRing(interactions, 12.dp * Otx.shapes.roundness)
                        .selectable(profile.selected, interactions, null, !accounts.switching, Role.RadioButton) { actions.run { tell("settings.selectYouTubeProfile", ProfileInput(profile.id)) } }
                        .heightIn(min = 56.dp).padding(8.dp),
                    Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
                ) {
                    AccountEntry(profile.name, profile.handle, profile.thumbnail, Modifier.weight(1f))
                    if (profile.selected) FtIcon("check", null, Modifier.size(24.dp), Otx.colors.primary)
                }
            }
        }
    }
}

@Composable
private fun AccountEntry(name: String, detail: String, avatar: String, modifier: Modifier = Modifier) = Row(modifier, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
    FtAvatar(avatar, 40.dp)
    Column {
        Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.rowTitle)
        if (detail.isNotEmpty()) Text(detail, color = Otx.colors.textSecondary, maxLines = 1, style = Otx.type.supporting)
    }
}

/** Whether YouTube itself keeps the account's watch history, which is a setting of the account and not of the app. */
@Composable
internal fun RemoteHistoryRow(row: SettingsRow) {
    val actions = LocalSettingsScope.current.actions
    val youtube = rememberAccounts().youtube ?: return
    SwitchRow(row, youtube.historyPaused == false, youtube.historyPaused != null && !youtube.changingHistory) { saves -> actions.run { tell("settings.pauseYouTubeHistory", PauseInput(!saves)) } }
}

/** Ending the sync asks what becomes of the playlists that it brought. */
@Composable
internal fun PlaylistSyncRow(row: SettingsRow) {
    val scope = LocalSettingsScope.current
    SwitchRow(row, rememberValue(row.settingId).value.isOn, !rememberDisabled(row.id).value) { syncs ->
        if (syncs) scope.actions.run { tell("settings.enableYouTubePlaylistSync") } else scope.endPlaylistSync("turnOff")
    }
}

private fun SettingsScope.endPlaylistSync(by: String) {
    fun end(keeps: Boolean) = actions.run { tell("settings.endYouTubePlaylistSync", PlaylistSyncEnd(by, keeps)) }
    actions.run {
        if (!Core.call<Boolean>("settings.hasYouTubePlaylists")) return@run end(false)
        overlays.prompt(
            title = t("$YOUTUBE.Keep Playlists Confirmation"), message = t("$YOUTUBE.Keep Playlists Details"),
            buttons = listOf(
                PromptButton(t("$YOUTUBE.Keep Playlists"), "check", primary = true) { end(true) },
                PromptButton(t("$YOUTUBE.Remove Playlists"), "trash", destructive = true) { end(false) },
                PromptButton(t("Cancel"), "xmark"),
            ),
        )
    }
}

@Composable
internal fun AccountActionsRow(row: SettingsRow) {
    val scope = LocalSettingsScope.current
    val accounts = rememberAccounts()
    val service = row.id.removeSuffix("Actions").lowercase()
    FtButtonGroup(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
        for (button in row.buttons) {
            val (enabled, action) = when (button.icon) {
                "arrows-rotate" -> (service !in accounts.syncing) to { scope.actions.run { tell("settings.syncAccount", ServiceInput(service)) } }
                "clock-rotate-left" -> !accounts.importingHistory to {
                    scope.overlays.confirm(t(button.labelKey), t("$YOUTUBE.Import Watch History Confirmation"), t(button.labelKey), button.icon, destructive = false) {
                        scope.actions.run { tell("settings.importYouTubeHistory") }
                    }
                }
                else -> true to { if (service == "youtube") scope.endPlaylistSync("signOut") else scope.actions.run { tell("settings.signOut", ServiceInput(service)) } }
            }
            FtButton(t(button.labelKey), action, icon = button.icon, enabled = enabled)
        }
    }
}

/** Signs in like a TV app: the user approves a code on a page of the service. */
@Composable
internal fun SignInDialog(service: String, onClosed: () -> Unit) {
    val scope = LocalSettingsScope.current
    val context = LocalContext.current
    val keys = when (service) { "youtube" -> YOUTUBE; "twitch" -> "Settings.Twitch Account Settings"; else -> "Settings.Odysee Account Settings" }
    var attempt by remember { mutableIntStateOf(0) }
    var code by remember { mutableStateOf<SignInCode?>(null) }
    var error by remember { mutableStateOf("") }
    var isDone by remember { mutableStateOf(false) }
    LaunchedEffect(attempt) {
        if (attempt == 0) return@LaunchedEffect
        code = null
        error = ""
        try {
            code = Core.call<ServiceInput, SignInCode>("settings.requestSignInCode", ServiceInput(service))
            // Closing the dialog cancels this, and with it the sign-in.
            tell("settings.completeSignIn", ServiceInput(service))
            isDone = true
        } catch (failure: CoreException) {
            error = failure.message.orEmpty()
        }
    }
    FormDialog(t("$keys.Sign In"), onClosed, buttons = { close ->
        LaunchedEffect(isDone) { if (isDone) close() }
        FtButton(t("Cancel"), close, icon = "xmark")
    }) {
        val shown = code
        when {
            attempt == 0 -> {
                Paragraph(t("$keys.Unofficial App Warning"), Modifier.padding(top = 31.dp), FontWeight.SemiBold)
                Paragraph(t("$keys.Sign In Explanation"))
                FtButtonGroup(Modifier.fillMaxWidth()) { FtButton(t("$YOUTUBE.Sign In Anyway"), { attempt++ }, icon = "right-to-bracket", tone = Tone.Primary) }
                Spacer(Modifier)
            }
            error.isNotEmpty() -> {
                ErrorText(error)
                FtButtonGroup(Modifier.fillMaxWidth()) { FtButton(t("Settings.Sync Settings.Try Again"), { attempt++ }, icon = "arrows-rotate") }
            }
            shown == null -> Box(Modifier.fillMaxWidth().padding(24.dp), Alignment.Center) { FtLoader(label = t("$YOUTUBE.Getting Sign-In Code")) }
            else -> {
                Paragraph(t("$keys.Sign In Instructions"), Modifier.padding(top = 31.dp))
                FtButtonGroup(Modifier.fillMaxWidth()) { FtButton(t("$YOUTUBE.Open Sign-In Page"), { scope.host.openInBrowser(shown.signInUrl) }, icon = "arrow-up-right-from-square", tone = Tone.Primary) }
                CenteredText(t("$YOUTUBE.Other Device Instructions"), Modifier.padding(top = 8.dp))
                SelectionContainer { Paragraph(shown.verificationUrl, weight = FontWeight.SemiBold) }
                DialogCode(shown.userCode)
                FtButtonGroup(Modifier.fillMaxWidth()) {
                    FtButton(t("$YOUTUBE.Copy Code"), {
                        context.copyText(t("$keys.Sign In"), shown.userCode)
                        scope.overlays.toast(t("$YOUTUBE.Code Copied"), "copy")
                    }, icon = "copy")
                }
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
                    FtLoader(LoaderSize.Inline)
                    Text(t("$YOUTUBE.Waiting for Approval"), color = Otx.colors.textSecondary, style = Otx.type.plain)
                }
            }
        }
    }
}

