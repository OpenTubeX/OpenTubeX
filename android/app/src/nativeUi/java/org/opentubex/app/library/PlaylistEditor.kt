package org.opentubex.app.library

import android.graphics.Bitmap
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.opentubex.app.core.Core
import org.opentubex.app.core.t
import org.opentubex.app.design.BoxWithConstraints
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtButtonGroup
import org.opentubex.app.design.FtHelp
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtSlider
import org.opentubex.app.design.FtSwitch
import org.opentubex.app.design.FtTextField
import org.opentubex.app.design.LoaderSize
import org.opentubex.app.design.Otx
import org.opentubex.app.design.Tone
import org.opentubex.app.design.inert
import org.opentubex.app.items.cards.ItemImage
import org.opentubex.app.model.PageInput
import org.opentubex.app.model.PlaylistEdit
import org.opentubex.app.model.PlaylistEditErrors

@Serializable
private data class EditInput(val page: String, val changed: JsonObject)

@Serializable
private data class CheckInput(val page: String, val name: String? = null, val description: String? = null)

/** The bookmark shown for the playlist: one of the app's glyphs by its name, an emoji, or a picture. */
internal data class BookmarkIcon(val type: String, val value: String) {
    fun toJson(): JsonElement = if (type == GLYPH) JsonPrimitive(value) else buildJsonObject { put("type", type); put("value", value) }

    companion object {
        const val GLYPH = "glyph"
        val Default = BookmarkIcon(GLYPH, "bookmark")

        fun of(json: JsonElement?): BookmarkIcon = when (json) {
            is JsonObject -> BookmarkIcon(json["type"]?.jsonPrimitive?.contentOrNull.orEmpty(), json["value"]?.jsonPrimitive?.contentOrNull.orEmpty())
            is JsonPrimitive -> BookmarkIcon(GLYPH, json.contentOrNull ?: "bookmark")
            else -> Default
        }
    }
}

private val EMOJI = listOf("⭐", "💖", "🕖", "🎬", "🎧", "🎮", "💡", "📌", "🚀", "🌈")

/** The glyphs by their names in the store, with the icon and message that show them. */
private val GLYPHS = listOf(
    Triple("bookmark", "far:bookmark", "Tab Organizer.Icon Labels.Bookmark"), Triple("clock", "clock", "Tab Organizer.Icon Labels.Clock"), Triple("heart", "heart", "Tab Organizer.Icon Labels.Favorites"),
    Triple("list", "list", "Playlists"), Triple("play", "play-outline", "Video.Player.Scroll Mini Player.Play"), Triple("film", "film", "Tab Organizer.Icon Labels.Videos"),
)

/** The changes to a playlist of the user that are not saved yet. [page] is the page of the core that shows it. */
internal class PlaylistEditor(val page: String, private val saved: PlaylistEdit) {
    val globalThreshold get() = saved.globalThreshold
    val defaultThumbnail get() = saved.defaultThumbnail
    var edit by mutableStateOf(saved)
    var icon by mutableStateOf(BookmarkIcon.of(saved.quickBookmarkIcon))
    var isLoadingThumbnail by mutableStateOf(false)
    var isLoadingIcon by mutableStateOf(false)
    var isSaving by mutableStateOf(false)
    val isBusy get() = isSaving || isLoadingThumbnail || isLoadingIcon

    // Another device can change the playlist meanwhile, so only what was changed here is saved.
    fun changes() = buildJsonObject {
        if (edit.name != saved.name) put("name", edit.name)
        if (edit.description != saved.description) put("description", edit.description)
        if (edit.addNewSourceVideos != saved.addNewSourceVideos) put("addNewSourceVideos", edit.addNewSourceVideos)
        if (edit.addVideosToTop != saved.addVideosToTop) put("addVideosToTop", edit.addVideosToTop)
        if (edit.shuffleByDefault != saved.shuffleByDefault) put("shuffleByDefault", edit.shuffleByDefault)
        if (edit.audioOnly != saved.audioOnly) put("audioOnly", edit.audioOnly)
        if (edit.musicMode != saved.musicMode) put("musicMode", edit.musicMode)
        if (edit.removeWatchedVideos != saved.removeWatchedVideos) put("removeWatchedVideos", edit.removeWatchedVideos)
        if (edit.removeWatchedVideosElsewhere != saved.removeWatchedVideosElsewhere) put("removeWatchedVideosElsewhere", edit.removeWatchedVideosElsewhere)
        if (edit.removeWatchedVideosThreshold != saved.removeWatchedVideosThreshold) put("removeWatchedVideosThreshold", edit.removeWatchedVideosThreshold)
        if (edit.customThumbnail != saved.customThumbnail) put("customThumbnail", edit.customThumbnail.orEmpty())
        if (icon != BookmarkIcon.of(saved.quickBookmarkIcon)) put("quickBookmarkIcon", icon.toJson())
    }

    companion object {
        /** The one that is open. It outlives the form, which leaves while the user scrolls to the videos. */
        var open by mutableStateOf<PlaylistEditor?>(null)
    }
}

/** Shows the form in place of what the page of the playlist tells about it. */
internal fun openPlaylistEditor(corePage: String) = Core.scope.launch { ask<PageInput, PlaylistEdit>("playlist.editable", PageInput(corePage))?.let { PlaylistEditor.open = PlaylistEditor(corePage, it) } }.let {}

@Composable
internal fun PlaylistForm(editor: PlaylistEditor) {
    var edit by editor::edit
    val errors by produceState(PlaylistEditErrors(), edit.name, edit.description) { value = ask("playlist.checkEdit", CheckInput(editor.page, edit.name, edit.description)) ?: value }
    val isValid = edit.name.isNotBlank() && errors.name == null && errors.description == null
    val close = { PlaylistEditor.open = null }
    fun save() {
        if (!isValid || editor.isBusy) return
        val changed = editor.changes()
        if (changed.isEmpty()) return close()
        editor.isSaving = true
        // The form can leave meanwhile, and the editor stays.
        Core.scope.launch {
            val isDone = ask<EditInput, Boolean>("playlist.edit", EditInput(editor.page, changed)) == true
            editor.isSaving = false
            if (isDone && PlaylistEditor.open === editor) close()
        }
    }
    BackHandler(onBack = close)
    val focus = remember { FocusRequester() }
    LaunchedEffect(editor) { focus.requestFocus() }

    val fields = @Composable { modifier: Modifier -> Column(modifier, Arrangement.spacedBy(2.dp)) {
        val emptyName = t("User Playlists.SinglePlaylistView.Toast.Playlist name cannot be empty. Please input a name.")
        val nameError = if (edit.name.isBlank()) emptyName else errors.name
        FtTextField(
            edit.name, { edit = edit.copy(name = it) }, t("User Playlists.Playlist Name"), Modifier.fillMaxWidth(), icon = "list", placeholder = t("Form Inputs.Example", "example" to t("Tab Organizer.Icon Labels.Music")),
            supportingText = nameError, isError = nameError != null, maxLength = 255, onSubmit = ::save, focusRequester = focus,
        )
        FtTextField(
            edit.description, { edit = edit.copy(description = it) }, t("User Playlists.Playlist Description"), Modifier.fillMaxWidth(), icon = "file-lines", placeholder = t("Form Inputs.Playlist Description Hint"),
            supportingText = errors.description, isError = errors.description != null, onSubmit = ::save,
        )
        Column(Modifier.padding(top = 10.dp)) {
            edit.addNewSourceVideos?.let { isOn -> Preference("User Playlists.Add New Source Videos", isOn, "User Playlists.Add New Source Videos Tooltip") { edit = edit.copy(addNewSourceVideos = it) } }
            Preference("User Playlists.Add new videos to the top (custom order)", edit.addVideosToTop) { edit = edit.copy(addVideosToTop = it) }
            Preference("User Playlists.Shuffle videos by default", edit.shuffleByDefault) { edit = edit.copy(shuffleByDefault = it) }
            Preference("User Playlists.Play audio only", edit.audioOnly, "User Playlists.Play audio only Tooltip") { edit = edit.copy(audioOnly = it) }
            Preference("Video.Player.Music Mode", edit.musicMode, "Settings.Player Settings.Player Controls.Music Mode Description") { edit = edit.copy(musicMode = it) }
            Preference("User Playlists.Remove videos once watched", edit.removeWatchedVideos, "User Playlists.Remove videos once watched Tooltip") { edit = edit.copy(removeWatchedVideos = it) }
            if (edit.removeWatchedVideos) Column(Modifier.padding(start = 24.dp)) {
                Preference("User Playlists.Also remove videos watched elsewhere", edit.removeWatchedVideosElsewhere, "User Playlists.Also remove videos watched elsewhere Tooltip") { edit = edit.copy(removeWatchedVideosElsewhere = it) }
                val threshold = edit.removeWatchedVideosThreshold
                Preference("User Playlists.Use global watched threshold", threshold == null, "User Playlists.Use global watched threshold Tooltip") { edit = edit.copy(removeWatchedVideosThreshold = if (it) null else editor.globalThreshold) }
                if (threshold != null) {
                    FtSlider(t("User Playlists.Removal threshold"), threshold, { edit = edit.copy(removeWatchedVideosThreshold = it) }, 0..100, Modifier.fillMaxWidth(), unit = "%")
                    Text(t("User Playlists.Removal threshold Tooltip"), color = Otx.colors.textSecondary, style = Otx.type.supporting)
                }
            }
        }
    } }
    val thumbnail = @Composable { ThumbnailPicker(edit.customThumbnail, editor.defaultThumbnail, editor.isLoadingThumbnail, { editor.isLoadingThumbnail = it }) { edit = edit.copy(customThumbnail = it) } }
    val bookmark = @Composable { BookmarkIconPicker(editor.icon, editor.isLoadingIcon, { editor.isLoadingIcon = it }) { editor.icon = it } }
    // Later changes would be lost once it is saved, as the form closes then.
    BoxWithConstraints(Modifier.fillMaxWidth().then(if (editor.isSaving) Modifier.inert() else Modifier)) {
        // The pickers stay side by side below the fields, or beside them.
        when {
            maxWidth >= 1000.dp -> Row(horizontalArrangement = Arrangement.spacedBy(32.dp)) {
                fields(Modifier.weight(1f))
                Box(Modifier.width(240.dp)) { thumbnail() }
                Box(Modifier.width(280.dp)) { bookmark() }
            }
            maxWidth >= 552.dp -> Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                fields(Modifier.fillMaxWidth())
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(32.dp, Alignment.CenterHorizontally)) {
                    Box(Modifier.width(240.dp)) { thumbnail() }
                    Box(Modifier.width(280.dp)) { bookmark() }
                }
            }
            else -> Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                fields(Modifier.fillMaxWidth())
                thumbnail()
                bookmark()
            }
        }
    }
    Spacer(Modifier.padding(vertical = 16.dp).fillMaxWidth().height(2.dp).background(Otx.colors.text))
    FtButtonGroup(Modifier.fillMaxWidth(), margin = 0.dp) {
        FtButton(t("User Playlists.Save Changes"), ::save, icon = "floppy-disk", tone = Tone.Primary, enabled = isValid && !editor.isBusy)
        FtButton(t("User Playlists.Cancel"), close, icon = "xmark", variant = ButtonVariant.Outlined)
    }
}

@Composable
private fun Preference(label: String, isOn: Boolean, help: String? = null, onChange: (Boolean) -> Unit) =
    FtSwitch(t(label), isOn, onChange, Modifier.fillMaxWidth(), after = help?.let { { FtHelp(t(it)) } })

@Composable
private fun Picker(title: String, gap: Dp = 8.dp, content: @Composable ColumnScope.() -> Unit) = Column(Modifier.fillMaxWidth()) {
    Text(title, Modifier.fillMaxWidth().padding(bottom = 6.dp).semantics { heading() }, Otx.colors.textSecondary, textAlign = TextAlign.Center, style = Otx.type.plainSmall)
    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(gap), Alignment.CenterHorizontally, content)
}

/** A picture of the user's own instead of the first video's. */
@Composable
private fun ThumbnailPicker(custom: String?, default: String?, isLoading: Boolean, onLoading: (Boolean) -> Unit, onChange: (String?) -> Unit) = Picker(t("User Playlists.Playlist Thumbnail")) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    Box(Modifier.size(240.dp, 135.dp).clip(Otx.shapes.medium), Alignment.Center) {
        ItemImage(custom ?: default, Modifier.fillMaxSize())
        if (isLoading) FtLoader(LoaderSize.Compact)
    }
    FtButtonGroup {
        FtButton(t("User Playlists.Choose Image"), {
            pickPicture(scope, context, onLoading) { picture ->
                val thumbnail = picture?.asPlaylistThumbnail()
                if (thumbnail == null) reportUnreadablePicture() else onChange(thumbnail)
            }
        }, icon = "file-image", enabled = !isLoading)
        if (custom != null) FtButton(t("User Playlists.Restore Default Thumbnail"), { onChange(null) }, icon = "arrow-rotate-left")
    }
}

/** What the quick bookmark button shows while it saves to this playlist. The options bring the gaps between them. */
@Composable
private fun BookmarkIconPicker(icon: BookmarkIcon, isLoading: Boolean, onLoading: (Boolean) -> Unit, onChange: (BookmarkIcon) -> Unit) = Picker(t("User Playlists.Quick Bookmark Icon"), gap = 0.dp) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var cropped by remember { mutableStateOf<Bitmap?>(null) }
    if (icon.type == "image") ItemImage(icon.value, Modifier.size(48.dp).clip(Otx.shapes.small))
    val gallery = Modifier.widthIn(max = 288.dp).selectableGroup()
    FlowRow(gallery, Arrangement.Center) {
        for ((name, glyph, label) in GLYPHS) PictureOption(glyph, t(label), icon == BookmarkIcon(BookmarkIcon.GLYPH, name), isSmall = true) { onChange(BookmarkIcon(BookmarkIcon.GLYPH, name)) }
    }
    FlowRow(gallery, Arrangement.Center) {
        for (emoji in EMOJI) PictureOption("emoji:$emoji", emoji, icon == BookmarkIcon("emoji", emoji), isSmall = true) { onChange(BookmarkIcon("emoji", emoji)) }
    }
    FlowRow(Modifier.padding(top = 4.dp), Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            EmojiParts(icon.value.takeIf { icon.type == "emoji" }, t("User Playlists.Custom Emoji"), { onChange(if (it == null) BookmarkIcon.Default else BookmarkIcon("emoji", it)) })
        }
        FtButton(t("User Playlists.Choose Image"), { pickPicture(scope, context, onLoading) { if (it == null) reportUnreadablePicture() else cropped = it } }, Modifier.padding(5.dp), icon = "file-image", enabled = !isLoading)
        if (icon.type != BookmarkIcon.GLYPH) FtButton(t("User Playlists.Use Bookmark Icon"), { onChange(BookmarkIcon.Default) }, Modifier.padding(5.dp), icon = "arrow-rotate-left")
    }
    cropped?.let { picture -> CropDialog(picture, isRound = false, { cropped = null }) { onChange(BookmarkIcon("image", it)) } }
}
