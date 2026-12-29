package org.opentubex.app.library

import android.graphics.Bitmap
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.text.BreakIterator
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.ControlFillScope
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtButtonGroup
import org.opentubex.app.design.FtColorField
import org.opentubex.app.design.FtHelp
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtSwitch
import org.opentubex.app.design.FtTextField
import org.opentubex.app.design.Otx
import org.opentubex.app.design.Tone
import org.opentubex.app.design.focusRing
import org.opentubex.app.design.inert
import org.opentubex.app.design.outlineBounds
import org.opentubex.app.design.parseHexColor
import org.opentubex.app.design.toHex
import org.opentubex.app.items.Effects
import org.opentubex.app.items.act
import org.opentubex.app.items.sheets.ProfileChipPicture
import org.opentubex.app.model.ProfileChip
import org.opentubex.app.model.ProfileEditor
import org.opentubex.app.model.ProfileIcon
import org.opentubex.app.model.Profiles
import org.opentubex.app.model.SaveProfile
import org.opentubex.app.model.SavedProfile
import org.opentubex.app.shell.rememberSlice

@Serializable
private data class SavedId(val id: String)

@Serializable
private data class TextColorInput(val background: String)

/** The literal that profiles have for a background that shows what is behind their picture. */
private const val TRANSPARENT = "transparent"

private val EMOJI = listOf("😀", "😎", "🤓", "🥳", "🤠", "👻", "🐱", "🐶", "🌈", "⭐")

/** The edits of a profile until they are saved. */
@Stable
internal class ProfileDraft(val saved: ProfileEditor) {
    var name by mutableStateOf(saved.name)
    var background by mutableStateOf(saved.background)
        private set
    /** The background without what is being mixed in the color picker. */
    private var chosenBackground = saved.background
    private var opaqueBackground = if (saved.background == TRANSPARENT) saved.themeColor else saved.background
    var icon by mutableStateOf(saved.icon)
        private set
    var isSeparate by mutableStateOf(saved.separate)
    var hasOwnSettings by mutableStateOf(saved.ownSettings)
    var isLoadingPicture by mutableStateOf(false)
    /** A new profile shows a person, or the first letter of its name, until the user picks something. */
    private var isAutomatic by mutableStateOf(saved.id == null)

    fun rename(name: String) {
        this.name = name
        if (isAutomatic) icon = automaticIcon()
    }

    fun choose(background: String) {
        this.background = background
        chosenBackground = background
        if (background != TRANSPARENT) opaqueBackground = background
    }

    /** Shows a color of the picker until [choose] or [stopMixing]. */
    fun mix(color: Color) {
        background = color.toHex()
    }

    /** Returns to the background before the picker, which can also be the theme color or none. */
    fun stopMixing() {
        background = chosenBackground
    }

    fun pick(icon: ProfileIcon) {
        isAutomatic = false
        show(icon)
    }

    fun clearIcon() {
        isAutomatic = true
        show(automaticIcon())
    }

    private fun automaticIcon() = if (name.isBlank()) saved.automaticIcons.unnamed else saved.automaticIcons.named

    private fun show(icon: ProfileIcon?) {
        this.icon = icon
        // Icons and letters would be hard to see without a background.
        if (background == TRANSPARENT && icon?.type != "image") choose(opaqueBackground)
    }
}

/** Edits a profile. [onDone] runs once it is saved, and [onCancel] when a new one is not wanted. */
@Composable
internal fun ProfileEditorCard(draft: ProfileDraft, modifier: Modifier = Modifier, onDone: () -> Unit, onCancel: () -> Unit) {
    val scope = rememberCoroutineScope()
    var isSaving by remember { mutableStateOf(false) }
    val saved = draft.saved
    fun canSave() = !isSaving && !draft.isLoadingPicture
    fun save() {
        if (!canSave()) return
        isSaving = true
        scope.launch {
            val input = SaveProfile(saved.id, if (saved.isMain) saved.name else draft.name.trim(), draft.background, draft.icon, draft.hasOwnSettings, draft.isSeparate)
            val result = ask<SaveProfile, SavedProfile>("profiles.save", input)
            isSaving = false
            Effects.run(result?.effect)
            if (result?.saved == true) onDone()
        }
    }
    Column(modifier.fillMaxWidth().plainCard().padding(start = 16.dp, top = 3.dp, end = 16.dp, bottom = 16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        // Later changes would be lost once a new one is saved, as the card closes then.
        Column(Modifier.fillMaxWidth().then(if (isSaving && saved.id == null) Modifier.inert() else Modifier), horizontalAlignment = Alignment.CenterHorizontally) {
            Colors(draft)
            Heading(t(if (saved.id == null) "Profile.Create Profile Name" else "Profile.Edit Profile Name"), Modifier.padding(top = 20.dp))
            FtTextField(
                if (saved.isMain) t("Profile.All Channels") else draft.name, draft::rename, t("Profile.Profile Name"), Modifier.widthIn(max = 350.dp).fillMaxWidth().outlineBounds(), icon = "circle-user",
                placeholder = t("Form Inputs.Example", "example" to t("Tab Organizer.Icon Labels.Music")), enabled = !saved.isMain, maxLength = 100, onSubmit = ::save,
            )
            if (!saved.isMain) Sharing(draft)
            Heading(t("Profile.Profile Icon"), Modifier.padding(top = 24.dp))
            IconChoice(draft)
            Heading(t("Profile.Profile Preview"), Modifier.padding(top = 24.dp))
            Preview(draft)
        }
        FtButtonGroup(Modifier.padding(top = 21.dp), gap = 12.dp, margin = 0.dp) {
            if (saved.id == null) {
                FtButton(t("Profile.Create Profile"), ::save, icon = "user-plus", tone = Tone.Primary, enabled = canSave())
                FtButton(t("Cancel"), onCancel, icon = "xmark", variant = ButtonVariant.Outlined)
            } else {
                FtButton(t("Profile.Update Profile"), ::save, icon = "user-check", tone = Tone.Primary, enabled = canSave())
                val default = rememberSlice("profiles.list", Profiles()).default
                FtButton(t("Profile.Make Default Profile"), { act("profiles.makeDefault", SavedId(saved.id)) }, icon = "far:bookmark", enabled = default != saved.id)
                if (!saved.isMain) FtButton(t("Profile.Delete Profile"), { Effects.call("profiles.delete", SavedId(saved.id)) }, icon = "trash", tone = Tone.Destructive)
            }
        }
    }
}

@Composable
private fun Heading(text: String, modifier: Modifier = Modifier) =
    Text(text, modifier.padding(bottom = 10.dp).semantics { heading() }, textAlign = TextAlign.Center, style = Otx.type.plain.copy(fontSize = 18.7.sp, lineHeight = 24.sp, fontWeight = FontWeight.Bold))

@Composable
private fun Colors(draft: ProfileDraft) = Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
    Heading(t("Profile.Color Picker"))
    val theme = draft.saved.themeColor
    FlowRow(Modifier.fillMaxWidth().selectableGroup(), Arrangement.Center) {
        ControlFillScope { Swatch(Otx.colors.primary, t("Profile.Theme Color"), draft.background == theme, { draft.choose(theme) }) { FtIcon("palette", null, Modifier.size(24.dp), Otx.colors.onPrimary) } }
        for (color in draft.saved.colors) Swatch(parseHexColor(color) ?: Otx.colors.primary, color, draft.background.equals(color, ignoreCase = true), { draft.choose(color) })
        if (draft.icon?.type == "image") Swatch(null, t("Profile.Transparent"), draft.background == TRANSPARENT, { draft.choose(TRANSPARENT) })
    }
    val primary = Otx.colors.primary
    val shown = if (draft.background == TRANSPARENT) Color.Black else parseHexColor(draft.background) ?: primary
    FtColorField(
        t("Profile.Custom Color"), shown, draft::mix, Modifier.padding(top = 5.dp).widthIn(max = 350.dp).fillMaxWidth(),
        onApply = { draft.choose(draft.background) }, onReset = draft::stopMixing,
    )
}

/** A color, or a checkerboard for none. */
@Composable
private fun Swatch(color: Color?, label: String, isSelected: Boolean, onClick: () -> Unit, content: @Composable () -> Unit = {}) {
    val interactions = remember { MutableInteractionSource() }
    val ring = Otx.colors.text
    Box(
        Modifier
            .size(56.dp)
            .drawBehind { if (isSelected) drawCircle(ring, 27.5.dp.toPx(), style = Stroke(3.dp.toPx())) }
            .focusRing(interactions, 28.dp)
            .clickable(interactions, indication = null, role = Role.RadioButton, onClick = onClick)
            .semantics {
                contentDescription = label
                selected = isSelected
            }
            .padding(4.dp)
            .clip(CircleShape)
            .drawBehind { if (color == null) drawCheckerboard(10.dp.toPx()) else drawRect(color) },
        Alignment.Center,
    ) { content() }
}

/** What the profile keeps to itself. Its data can't be joined with that of the others later. */
@Composable
private fun Sharing(draft: ProfileDraft) = Column(Modifier.padding(top = 20.dp), Arrangement.spacedBy(4.dp)) {
    val saved = draft.saved
    if (saved.id == null) FtSwitch(t("Profile.Keep Data Separate"), draft.isSeparate, { draft.isSeparate = it }, after = { FtHelp(t("Profile.Keep Data Separate Tooltip")) })
    else if (saved.separate) Row(Modifier.padding(top = 12.dp).widthIn(max = 480.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        FtIcon("user-lock", null, Modifier.size(19.2.dp), Otx.colors.textTertiary)
        Text(t("Profile.Separate Profile Note"), color = Otx.colors.textTertiary, style = Otx.type.plain)
    }
    if (saved.canHaveOwnSettings) FtSwitch(t("Profile.Keep Settings Separate"), draft.hasOwnSettings, { draft.hasOwnSettings = it }, after = { FtHelp(t("Profile.Keep Settings Separate Tooltip")) })
}

@Composable
private fun IconChoice(draft: ProfileDraft) = Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterHorizontally) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var cropped by remember { mutableStateOf<Bitmap?>(null) }
    val icon = draft.icon
    FlowRow(Modifier.widthIn(max = 350.dp).selectableGroup(), Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(6.dp)) {
        for (choice in draft.saved.icons) PictureOption(choice.name, choice.label, icon?.type == "icon" && icon.value == choice.icon) { draft.pick(ProfileIcon("icon", choice.icon)) }
    }
    FlowRow(Modifier.widthIn(max = 350.dp).selectableGroup(), Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(6.dp)) {
        for (emoji in EMOJI) PictureOption("emoji:$emoji", emoji, icon == ProfileIcon("emoji", emoji)) { draft.pick(ProfileIcon("emoji", emoji)) }
    }
    EmojiField(icon?.value?.takeIf { icon.type == "emoji" }, t("Profile.Custom Emoji"), { if (it == null) draft.clearIcon() else draft.pick(ProfileIcon("emoji", it)) })
    FtButtonGroup(gap = 10.dp) {
        FtButton(t("Profile.Choose Image"), { pickPicture(scope, context, { draft.isLoadingPicture = it }) { if (it == null) reportUnreadablePicture() else cropped = it } }, icon = "file-image", enabled = !draft.isLoadingPicture)
        if (icon != null && icon.type != "initial") FtButton(t("Profile.Use Initial"), draft::clearIcon, icon = "arrow-rotate-left")
    }
    cropped?.let { picture ->
        CropDialog(picture, isRound = true, { cropped = null }) {
            draft.pick(ProfileIcon("image", it))
            // Its own shape shows, unless the user gives it a background again.
            draft.choose(TRANSPARENT)
        }
    }
}

@Composable
private fun Preview(draft: ProfileDraft) {
    val foreground by produceState<String?>(null, draft.background) { value = ask("profiles.textColor", TextColorInput(draft.background)) }
    val icon = draft.icon
    val name = when (icon?.type) {
        "icon" -> draft.saved.icons.find { it.icon == icon.value }?.name ?: icon.value
        "emoji", "image" -> "${icon.type}:${icon.value}"
        else -> null
    }
    val initial = remember(draft.name) { BreakIterator.getCharacterInstance().run { setText(draft.name); draft.name.take(next().coerceAtLeast(0)) } }
    ProfileChipPicture(ProfileChip("", draft.name, name, initial, draft.background, foreground), 75.dp)
}
