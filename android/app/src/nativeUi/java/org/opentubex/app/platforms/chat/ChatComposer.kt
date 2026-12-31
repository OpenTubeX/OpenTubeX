package org.opentubex.app.platforms.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.put
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtLoader
import org.opentubex.app.design.FtSelect
import org.opentubex.app.design.LoaderSize
import org.opentubex.app.design.Otx
import org.opentubex.app.design.SelectOption
import org.opentubex.app.design.isAtEnd
import org.opentubex.app.design.leavesWithArrowKeys
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.tabular
import org.opentubex.app.design.userText
import org.opentubex.app.platforms.media.Divider
import org.opentubex.app.platforms.media.MediaUi
import org.opentubex.app.platforms.media.rememberMediaSlice
import org.opentubex.app.design.press
import org.opentubex.app.shell.pages.KeepDraft

/** Twitch's longest message. */
private const val MAX_LENGTH = 500
/** The message box scrolls when it has more. */
private const val MAX_LINES = 5

/**
 * Where the signed-in account writes, with what applies to that: the modes of
 * the chat, whom it answers, the emotes and the translation. Twitch's notices
 * stay after signing out, as they can be about the last message.
 */
@Composable
internal fun ChatComposer(state: ChatState, ui: MediaUi) {
    if (state.account == null && state.notice == null) return
    var picksEmotes by remember { mutableStateOf(false) }
    val small = Otx.type.supporting.copy(fontSize = 13.sp, lineHeight = 18.sp)
    // Closes the keyboard to make room for what opens instead
    val focusManager = LocalFocusManager.current
    Divider()
    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)) {
        val account = state.account
        val composer = if (account == null) null else rememberMediaSlice<ComposerState>(ui, "twitchChat.composer")
        val suggestions = composer?.suggestions.orEmpty()
        // Which one the keys of a keyboard pick
        var picked by remember(suggestions) { mutableIntStateOf(0) }
        // The keyboard of a small phone leaves little room, which the message box needs first.
        val scroll = rememberScrollState()
        // What a translated message will say comes last, and has to be seen before it is sent.
        val translation = composer?.translation
        LaunchedEffect(translation?.loading, translation?.sends, scroll.maxValue) { if (translation != null && suggestions.isEmpty()) scroll.scrollTo(scroll.maxValue) }
        Column(Modifier.weight(1f, fill = false).fillMaxWidth().verticalScroll(scroll), Arrangement.spacedBy(6.dp)) {
            if (state.modes.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                FtIcon("shield-halved", null, Modifier.padding(top = 2.dp).size(13.dp), Otx.colors.textSecondary)
                Text(state.modes.joinToString(" · "), color = Otx.colors.textSecondary, style = small)
            }
            state.notice?.let { Text(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, Otx.colors.textSecondary, style = small) }
            if (picksEmotes && state.canPickEmotes && account != null) EmotePicker(ui, state.emotesRevision, Modifier.heightIn(max = 220.dp)) { emote -> ui.call("twitchChat.insertEmote") { put("name", emote.name) } }
            state.reply?.let { reply ->
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                    FtIcon("reply", null, Modifier.size(14.dp), Otx.colors.accent)
                    Text(reply.label, style = small.copy(fontWeight = FontWeight.SemiBold), maxLines = 1)
                    Text(reply.text, Modifier.weight(1f), Otx.colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis, style = small.userText())
                    FtIconButton("xmark", t("Twitch Chat.Cancel Reply"), { ui.reply(null) }, size = 32.dp, iconSize = 16.dp)
                }
            }
            translation?.let { TranslateBar(it, ui, small) }
            if (suggestions.isNotEmpty()) Suggestions(suggestions, picked, composer?.suggestionsLabel.orEmpty(), ui)
            // The same space before the message box, unless there is nothing above it
            if (account != null) Spacer(Modifier)
        }
        if (account == null) return@Column
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(2.dp), Alignment.Bottom) {
            MessageBox(
                account, composer, ui, Modifier.weight(1f), suggests = suggestions.isNotEmpty(), onFocus = { if (it) picksEmotes = false },
                onKey = { key ->
                    if (suggestions.isNotEmpty()) when (key) {
                        Key.DirectionDown -> picked = (picked + 1) % suggestions.size
                        Key.DirectionUp -> picked = (picked + suggestions.size - 1) % suggestions.size
                        Key.Enter, Key.NumPadEnter, Key.Tab -> ui.suggest(suggestions[picked])
                        Key.Escape -> ui.call("twitchChat.dismissSuggestions")
                        else -> return@MessageBox false
                    } else when (key) {
                        Key.DirectionUp -> ui.call("twitchChat.recall") { put("step", 1) }
                        Key.DirectionDown -> ui.call("twitchChat.recall") { put("step", -1) }
                        // Escape ends the reply before it closes the chat.
                        Key.Escape -> if (state.reply != null) ui.reply(null) else return@MessageBox false
                        else -> return@MessageBox false
                    }
                    true
                },
            )
            composer?.charactersLeft?.let { left ->
                Text(
                    "${left.count}", Modifier.align(Alignment.CenterVertically).semantics { contentDescription = left.label },
                    if (left.count == 0) Otx.colors.accent else Otx.colors.textSecondary, style = Otx.type.caption.tabular(),
                )
            }
            if (state.canTranslate) FtIconButton("language", t("Twitch Chat.Translate Your Messages"), { ui.call("twitchChat.toggleTranslation") }, selected = composer?.translation != null, iconSize = 21.dp)
            if (state.canPickEmotes) FtIconButton("face-smile", t("Emote Picker.Emotes"), { picksEmotes = !picksEmotes; focusManager.clearFocus() }, selected = picksEmotes, iconSize = 21.dp)
            state.rewards?.let { rewards -> FtIconButton("coins", rewards.label, { ui.call("twitchChat.toggleRewards"); focusManager.clearFocus() }, selected = rewards.open, iconSize = 21.dp) }
        }
    }
}

private fun MediaUi.reply(id: String?) = call("twitchChat.reply") { put("id", id) }
private fun MediaUi.suggest(suggestion: ChatSuggestion) = call("twitchChat.suggest") { put("key", JsonPrimitive(suggestion.key)) }

/** @param onKey takes the keys of a keyboard before the text does, and tells whether it used them */
@Composable
private fun MessageBox(account: ChatAccount, composer: ComposerState?, ui: MediaUi, modifier: Modifier, suggests: Boolean, onFocus: (Boolean) -> Unit, onKey: (Key) -> Boolean) {
    var field by remember { mutableStateOf(TextFieldValue("")) }
    // The core has the text of every box of this chat, such as the one beside the video in fullscreen, but the last letters only after a moment.
    KeepDraft("chat") { field.text.isNotBlank() || !composer?.text.isNullOrBlank() }
    /** Of the text that the core wrote last. */
    var revision by remember { mutableIntStateOf(0) }
    // Until the user types here, the box shows what the core has, which another box of this chat may have changed.
    var isEdited by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    val scope = rememberCoroutineScope()
    val emoteField = remember { EmoteFieldState() }
    val images = composer?.emotes.orEmpty()
    val emotes = remember(field.text, images, emoteField.typingEnd) { emoteWords(field.text, images, emoteField.typingEnd) }
    // One change after the other, and only the last one while the core is busy.
    val typed = remember(ui) { MutableStateFlow<TextFieldValue?>(null) }
    LaunchedEffect(ui) { typed.filterNotNull().collect { ui.callRaw("twitchChat.type") { put("text", it.text); put("caret", it.selection.end) } } }
    // The text on its way, until the core has emptied the field.
    var sending by remember { mutableStateOf<String?>(null) }
    // What the core wrote: a mention, an emote, a message sent before, or nothing after sending.
    LaunchedEffect(composer?.revision, if (isEdited) null else composer?.text) {
        if (composer == null || isEdited && composer.revision == revision) return@LaunchedEffect
        revision = composer.revision
        isEdited = false
        emoteField.typingEnd = -1
        // Typing the same text again would be no change otherwise, such as after sending it.
        typed.value = null
        sending = null
        field = TextFieldValue(composer.text, TextRange(composer.caret.coerceIn(0, composer.text.length)))
    }
    var focusRequests by remember { mutableIntStateOf(-1) }
    LaunchedEffect(composer?.focusRequests) {
        val requests = composer?.focusRequests ?: return@LaunchedEffect
        if (focusRequests in 0 until requests) focus.requestFocus()
        focusRequests = requests
    }
    fun send() {
        if (field.text.isBlank() || !account.joined) return
        val text = field.text
        if (text == sending) return
        sending = text
        scope.launch {
            try {
                ui.callRaw("twitchChat.type") { put("text", text); put("caret", text.length) }
                ui.callRaw("twitchChat.send")
            } finally {
                sending = null
            }
        }
    }
    val colors = Otx.colors
    val shape = RoundedCornerShape(20.dp * Otx.shapes.roundness)
    var isFocused by remember { mutableStateOf(false) }
    val canSend = field.text.isNotBlank()
    Row(
        // In line with the buttons beside it while it has one line
        modifier.padding(vertical = 4.dp).background(colors.searchBar, shape).border(lineWidth(if (isFocused) 2.dp else 1.dp), if (isFocused) colors.primary else Color.Transparent, shape)
            .heightIn(min = 40.dp).padding(start = 14.dp, end = if (canSend) 0.dp else 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val style = Otx.type.body
        // Like on Twitch, the box grows with a long message for a few lines, then scrolls.
        val lines = with(LocalDensity.current) { (style.lineHeight * MAX_LINES).toDp() }
        Box(Modifier.weight(1f).heightIn(max = lines + 16.dp).verticalScroll(rememberScrollState()).padding(vertical = 8.dp)) {
            BasicTextField(
                field,
                { next ->
                    // IRC ends a message at a line break.
                    val text = next.text.replace('\n', ' ')
                    if (text.length > MAX_LENGTH && text.length > field.text.length) return@BasicTextField
                    if (text != field.text) {
                        isEdited = true
                        emoteField.typingEnd = if (text.length > field.text.length && next.selection.collapsed) next.selection.end else -1
                    }
                    field = withoutHalfEmotes(field.text, next.copy(text = text), emotes)
                    typed.value = field
                },
                Modifier
                    .fillMaxWidth()
                    .focusRequester(focus)
                    .onFocusChanged {
                        isFocused = it.isFocused
                        onFocus(it.isFocused)
                    }
                    // The arrow keys choose a suggestion first.
                    .then(if (suggests) Modifier else Modifier.leavesWithArrowKeys { field.isAtEnd(it) })
                    .onPreviewKeyEvent { event ->
                        if (event.isShiftPressed || event.isCtrlPressed || event.isAltPressed) return@onPreviewKeyEvent false
                        // Messages have no line breaks, so Enter sends them. The keyboard on the screen has its own button.
                        val isEnter = event.key == Key.Enter || event.key == Key.NumPadEnter
                        if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent isEnter
                        if (onKey(event.key)) return@onPreviewKeyEvent true
                        if (isEnter) send()
                        isEnter
                    }
                    .semantics { contentDescription = account.placeholder },
                enabled = account.joined,
                textStyle = style.copy(color = colors.text).userText(),
                keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences, imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions { send() },
                visualTransformation = rememberEmoteGaps(emotes, style),
                onTextLayout = { emoteField.layout = it },
                cursorBrush = SolidColor(colors.primary),
            ) { input ->
                Box(contentAlignment = Alignment.CenterStart) {
                    if (field.text.isEmpty()) Text(account.placeholder, color = colors.textTertiary, maxLines = 1, overflow = TextOverflow.Ellipsis, style = style)
                    input()
                    Box(Modifier.matchParentSize()) { EmoteImages(emotes, emoteField) }
                }
            }
        }
        if (canSend) FtIconButton("paper-plane", t("Twitch Account.Send"), ::send, Modifier.alpha(if (account.joined) 1f else 0.38f), size = 40.dp, iconSize = 18.dp, enabled = account.joined, tint = colors.primary)
    }
}

/** What completes the word being typed: a viewer, an emote or a command. */
@Composable
private fun Suggestions(suggestions: List<ChatSuggestion>, picked: Int, label: String, ui: MediaUi) = Column(
    Modifier.widthIn(max = 320.dp).background(Otx.colors.cardInset, Otx.shapes.medium).padding(4.dp).semantics { contentDescription = label },
) {
    val pickedRow = remember { BringIntoViewRequester() }
    LaunchedEffect(picked, suggestions) { pickedRow.bringIntoView() }
    for ((index, suggestion) in suggestions.withIndex()) Row(
        Modifier.fillMaxWidth().clip(Otx.shapes.small).then(if (index == picked) Modifier.bringIntoViewRequester(pickedRow).background(Otx.colors.selected) else Modifier)
            .press { ui.suggest(suggestion) }.heightIn(min = 36.dp).padding(horizontal = 8.dp),
        Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
    ) {
        suggestion.image?.let { ChatImage(it, null, Modifier.size(24.dp)) }
        Text(suggestion.name, color = chatColor(suggestion.color) ?: Otx.colors.text, maxLines = 1, style = Otx.type.supporting.copy(fontWeight = FontWeight.SemiBold))
        suggestion.detail?.let { Text(it, color = Otx.colors.textSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis, style = Otx.type.caption) }
    }
}

/** The language that messages are sent in, and what they say in it. */
@Composable
private fun TranslateBar(translation: OutgoingTranslation, ui: MediaUi, style: androidx.compose.ui.text.TextStyle) = Column(
    Modifier.fillMaxWidth().background(Otx.colors.cardInset, Otx.shapes.medium).padding(8.dp), Arrangement.spacedBy(4.dp),
) {
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        FtIcon("language", null, Modifier.size(18.dp), Otx.colors.accent)
        FtSelect(
            t("Twitch Chat.Translate Into"), translation.languages.map { SelectOption(it.value, it.label) }, translation.language,
            { language -> ui.call("twitchChat.setLanguage") { put("language", language) } }, Modifier.weight(1f), showsLabel = false,
        )
        if (translation.canEdit) FtIconButton("pen-to-square", t("Twitch Chat.Edit Translation"), { ui.call("twitchChat.editTranslation") }, size = 36.dp, iconSize = 18.dp)
        FtIconButton("xmark", t("Twitch Chat.Stop Translating Your Messages"), { ui.call("twitchChat.toggleTranslation") }, size = 36.dp, iconSize = 18.dp)
    }
    Row(Modifier.semantics { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(6.dp)) {
        if (translation.loading) FtLoader(LoaderSize.Inline, Modifier.size(16.dp))
        Text(translation.hint, color = if (translation.sends == null) Otx.colors.textSecondary else Otx.colors.text, style = if (translation.sends == null) style else style.copy(fontWeight = FontWeight.SemiBold))
        translation.sends?.let { Text(it, Modifier.weight(1f), Otx.colors.textSecondary, style = style.userText()) }
    }
}
