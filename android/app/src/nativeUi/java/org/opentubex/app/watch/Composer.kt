package org.opentubex.app.watch

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.Otx
import org.opentubex.app.design.OutlinedFrame
import org.opentubex.app.design.SuggestionChoice
import org.opentubex.app.design.isAtEnd
import org.opentubex.app.design.leavesWithArrowKeys
import org.opentubex.app.design.lineWidth
import org.opentubex.app.design.userText
import org.opentubex.app.items.act
import org.opentubex.app.model.YouTubeAccount
import org.opentubex.app.shell.MenuEntry
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.rememberSlice

private const val MAX_LENGTH = 10_000
/** What a handle consists of, as in youTubeComments.js. */
private const val HANDLE = """\p{L}\p{M}\p{N}_.\-·"""
/** A mention before the cursor, with what is typed of the name. */
private val TYPED_MENTION = Regex("""(?:^|[^$HANDLE@])@([^\s@]{0,30})\z""")
private val ENTER = setOf(Key.Enter, Key.NumPadEnter)
private val HANDLE_LETTER = Regex("[$HANDLE]")
/** What can stand before a mention, as in youTubeComments.js. */
private val BEFORE_HANDLE = Regex("[^$HANDLE@]")

@Immutable
@Serializable
internal data class Mention(val handle: String, val channelId: String)

/** What is written so far. [mentions] are those that were picked from the suggestions. */
@Immutable
@Serializable
internal data class Draft(val text: String = "", val mentions: List<Mention> = emptyList())

/** @param at where its `@` is */
internal data class TypedMention(val at: Int, val name: String)

@Serializable
private data class Posted(val posted: Boolean = false, val saved: Boolean = false)

internal sealed interface ComposerTarget {
    val key: String

    data object New : ComposerTarget {
        override val key = "new"
    }
    /** @param isNested answers a reply, whose author it then mentions, as on YouTube */
    data class Reply(val comment: Comment, val isNested: Boolean) : ComposerTarget {
        override val key = "reply:${comment.id}"
        val draft: Draft get() = if (isNested && comment.author.startsWith("@") && comment.authorId.isNotEmpty()) Draft("${comment.author} ", listOf(Mention(comment.author, comment.authorId))) else Draft()
    }
    data class Edit(val commentId: String) : ComposerTarget {
        override val key = "edit:$commentId"
    }
}

/** The line that opens the box for a new comment. */
@Composable
internal fun NewComment(comments: CommentsUi, account: CommentAccount, modifier: Modifier = Modifier) {
    var isOpen by rememberSaveable { mutableStateOf(false) }
    if (isOpen) return Composer(comments, account, ComposerTarget.New, modifier, onDone = { isOpen = false })
    val line = Otx.colors.textSecondary
    val lineWidth = lineWidth(1.dp)
    Row(modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
        AccountAvatar(account)
        Box(
            Modifier
                .weight(1f)
                .heightIn(min = 40.dp)
                .drawBehind { drawRect(line, Offset(0f, size.height - lineWidth.toPx()), Size(size.width, lineWidth.toPx())) }
                .clickable(role = Role.Button) { isOpen = true }
                .padding(horizontal = 4.dp, vertical = 8.dp),
            Alignment.CenterStart,
        ) { Text(t("YouTube Account.Add a comment"), color = line, style = Otx.type.plain) }
    }
}

/** The channel that comments. Accounts with several switch it with a tap. */
@Composable
private fun AccountAvatar(account: CommentAccount) {
    if (account.channels <= 1) return FtAvatar(account.thumbnail, 40.dp, contentDescription = account.name)
    val channels = rememberSlice<YouTubeAccount?>("accounts.youTube", null)?.channels.orEmpty()
    val label = t("YouTube Account.Switch Channel")
    FtAvatar(
        account.thumbnail, 40.dp, contentDescription = label,
        modifier = Modifier.clip(Otx.shapes.full).rowButton({
            ShellOverlays.menu(label, channels.map { channel ->
                MenuEntry(channel.name, detail = channel.handle, image = channel.avatar, checked = channel.selected) { act("accounts.youTube.selectChannel", buildJsonObject { put("pageId", channel.pageId) }) }
            })
        }, shape = Otx.shapes.full, label = label),
    )
}

/** Writes a comment or reply, or changes one. What is typed stays when it could not be sent. */
@Composable
internal fun Composer(comments: CommentsUi, account: CommentAccount, target: ComposerTarget, modifier: Modifier = Modifier, onDone: () -> Unit) {
    val scope = rememberCoroutineScope()
    val focus = remember { FocusRequester() }
    var draft by remember(target.key) { mutableStateOf(comments.drafts[target.key] ?: (target as? ComposerTarget.Reply)?.draft ?: Draft()) }
    var field by remember(target.key) { mutableStateOf(TextFieldValue(draft.text, TextRange(draft.text.length))) }
    var suggestions by remember { mutableStateOf<List<MentionCandidate>>(emptyList()) }
    /** What [suggestions] answer, as those of the last letter show until the next ones come. */
    var suggestedFor by remember { mutableStateOf("") }
    val choice = remember { SuggestionChoice(start = 0) }
    /** Where the mention is whose suggestions the user closed. */
    var closedAt by remember(target.key) { mutableIntStateOf(-1) }
    /** What an edited comment says until it is saved. */
    var saved by remember(target.key) { mutableStateOf<String?>(null) }
    val threadOf = when (target) {
        ComposerTarget.New -> null
        is ComposerTarget.Reply -> target.comment.id
        is ComposerTarget.Edit -> target.commentId
    }

    fun keep(next: Draft) {
        draft = next
        comments.drafts[target.key] = next
    }

    LaunchedEffect(target.key) {
        if (target is ComposerTarget.Edit) comments.ask<Draft>("setEditing") { put("commentId", target.commentId) }?.let {
            saved = it.text
            // Also when the user has emptied it
            if (target.key in comments.drafts) return@let
            keep(it)
            field = TextFieldValue(it.text, TextRange(it.text.length))
        }
        focus.requestFocus()
    }
    val typed = field.typedMention(draft.mentions)?.takeIf { it.at != closedAt }
    LaunchedEffect(typed?.name) {
        suggestions = if (typed == null) emptyList() else comments.ask<List<MentionCandidate>>("mentions") { put("commentId", threadOf); put("query", typed.name) }.orEmpty()
        suggestedFor = typed?.name.orEmpty()
        choice.clear()
    }

    fun mention(person: MentionCandidate) {
        val (at) = typed ?: return
        val text = field.text.replaceRange(at, field.selection.start, "${person.handle} ")
        if (text.length > MAX_LENGTH) return
        field = TextFieldValue(text, TextRange(at + person.handle.length + 1))
        keep(Draft(text, (draft.mentions + Mention(person.handle, person.channelId)).distinct()))
    }

    // The field stays in view on its own. The buttons below it have to, too, over the keyboard that opens.
    val whole = remember { BringIntoViewRequester() }
    var isFocused by remember { mutableStateOf(false) }
    val keyboard = WindowInsets.ime
    val density = LocalDensity.current
    LaunchedEffect(isFocused) {
        if (isFocused) snapshotFlow { keyboard.getBottom(density) to suggestions.size }.collectLatest {
            withFrameNanos {}
            whole.bringIntoView()
        }
    }

    val canSubmit = draft.text.isNotBlank() && !account.posting && (target !is ComposerTarget.Edit || saved != null && draft.text.trim() != saved?.trim())
    /** The core only says that it posts after a moment, in which a held key repeats. */
    var isSending by remember(target.key) { mutableStateOf(false) }
    fun submit() {
        if (isSending) return
        isSending = true
        val sent = draft
        scope.launch {
            val answer = when (target) {
                is ComposerTarget.Edit -> comments.ask<Posted>("edit", target.commentId) { put("text", sent.text); put(sent.mentions) }
                is ComposerTarget.Reply -> comments.ask<Posted>("post") { put("parentId", target.comment.id); put("text", sent.text); put(sent.mentions) }
                ComposerTarget.New -> comments.ask<Posted>("post") { put("text", sent.text); put(sent.mentions) }
            }
            if (answer?.posted != true && answer?.saved != true) {
                isSending = false
                return@launch
            }
            comments.drafts.remove(target.key)
            onDone()
        }
    }

    val isSuggesting = isFocused && typed != null && suggestions.isNotEmpty()
    fun onKey(event: KeyEvent): Boolean {
        if (event.type != KeyEventType.KeyDown || event.isShiftPressed) return false
        if ((event.isCtrlPressed || event.isMetaPressed) && !event.isAltPressed && event.key in ENTER) {
            if (canSubmit) submit()
            return true
        }
        if (!isSuggesting) return false
        if (event.key == Key.Escape) {
            closedAt = typed.at
            return true
        }
        if (typed.name != suggestedFor) return false
        return choice.onKey(event, suggestions.size, canRemove = { false }, onPick = { mention(suggestions[it]) }, onRemove = {})
    }

    Row(modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
        if (target == ComposerTarget.New) AccountAvatar(account)
        Column(Modifier.weight(1f).withLabelAbove().bringIntoViewRequester(whole), Arrangement.spacedBy(8.dp)) {
            val label = t(if (target is ComposerTarget.Edit) "YouTube Account.Edit Comment" else if (target is ComposerTarget.Reply) "YouTube Account.Add a reply" else "YouTube Account.Add a comment")
            val icon = if (target is ComposerTarget.Edit) "pen-to-square" else if (target is ComposerTarget.Reply) "reply" else "comment"
            Box {
                OutlinedFrame(label, icon, isFocused, isError = false, enabled = !account.posting, minHeight = 80.dp) {
                    BasicTextField(
                        field,
                        { next ->
                            // Keyboards write the Enter that picks a suggestion instead of pressing it.
                            if (isSuggesting && typed.name == suggestedFor && next.text == StringBuilder(field.text).insert(field.selection.start, '\n').toString()) {
                                return@BasicTextField mention(suggestions[choice.index])
                            }
                            val changed = next.withWholeMentions(field, draft.mentions)
                            if (changed.text.length > MAX_LENGTH && changed.text.length > field.text.length) return@BasicTextField
                            field = changed
                            // A new mention in the place of a closed one suggests again.
                            if (changed.text.getOrNull(closedAt) != '@') closedAt = -1
                            if (changed.text != draft.text) keep(Draft(changed.text, mentionRanges(changed.text, draft.mentions).let { ranges -> draft.mentions.filter { mention -> ranges.any { it.mention == mention } } }))
                        },
                        Modifier.fillMaxWidth().heightIn(max = 180.dp).focusRequester(focus).onFocusChanged { isFocused = it.isFocused }.leavesWithArrowKeys { field.isAtEnd(it) }.onPreviewKeyEvent(::onKey).semantics { contentDescription = label },
                        enabled = !account.posting,
                        textStyle = Otx.type.field.copy(color = Otx.colors.text).userText(),
                        keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences),
                        visualTransformation = mentionColors(draft.mentions, Otx.colors.link),
                        cursorBrush = SolidColor(Otx.colors.primary),
                    ) { text ->
                        Box(Modifier.padding(16.dp)) {
                            if (field.text.isEmpty()) Text(t("Form Inputs.Enter Text"), color = Otx.colors.token("input-placeholder", Otx.colors.textTertiary), style = Otx.type.field)
                            text()
                        }
                    }
                }
                if (isSuggesting) MentionSuggestions(suggestions, choice, ::mention) { closedAt = typed.at }
            }
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp, Alignment.End), Alignment.CenterVertically) {
                FtButton(t("Cancel"), { comments.drafts.remove(target.key); onDone() }, Modifier.padding(5.dp), icon = "xmark", variant = ButtonVariant.Text, enabled = !account.posting)
                val action = if (target is ComposerTarget.Edit) "YouTube Account.Save" else if (target is ComposerTarget.Reply) "YouTube Account.Reply" else "YouTube Account.Comment"
                FtButton(
                    t(action), ::submit, Modifier.padding(5.dp), icon = if (target is ComposerTarget.Edit) "check" else icon,
                    enabled = canSubmit,
                )
            }
        }
    }
}

/** Shows the people that were picked like the links that they will be. */
private fun mentionColors(mentions: List<Mention>, color: Color) = VisualTransformation { text ->
    TransformedText(
        buildAnnotatedString {
            append(text)
            for (range in mentionRanges(text.text, mentions)) addStyle(SpanStyle(color), range.start, range.end)
        },
        OffsetMapping.Identity,
    )
}

/** Lets the label of the field reach into the space above, which is meant for the outline. */
internal fun Modifier.withLabelAbove() = layout { measurable, constraints ->
    val rise = LABEL_RISE.roundToPx()
    val placeable = measurable.measure(constraints)
    layout(placeable.width, placeable.height - rise) { placeable.place(0, -rise) }
}

private fun JsonObjectBuilder.put(mentions: List<Mention>) {
    putJsonArray("mentions") { for (mention in mentions) addJsonObject { put("handle", mention.handle); put("channelId", mention.channelId) } }
}

/** The mention that the cursor is in, unless it is one of [mentions] that were picked already. */
internal fun TextFieldValue.typedMention(mentions: List<Mention>): TypedMention? {
    if (!selection.collapsed) return null
    val name = TYPED_MENTION.find(text.take(selection.start))?.groupValues?.get(1) ?: return null
    val at = selection.start - name.length - 1
    return if (mentionRanges(text, mentions).any { at in it }) null else TypedMention(at, name)
}

/** Where a mention that was picked is in the text. */
internal data class MentionRange(val start: Int, val end: Int, val mention: Mention) {
    operator fun contains(index: Int) = index in start until end
}

/** Every whole-word occurrence of a handle, as findCommentMentions in youTubeComments.js finds them for the comment that is sent. */
internal fun mentionRanges(text: String, mentions: List<Mention>): List<MentionRange> {
    val found = mentions.flatMap { mention ->
        generateSequence(text.indexOf(mention.handle)) { text.indexOf(mention.handle, it + mention.handle.length) }.takeWhile { it >= 0 }
            .map { MentionRange(it, it + mention.handle.length, mention) }
            .filter { range ->
                // Periods after a handle can end the sentence.
                val next = (range.end until text.length).firstOrNull { text[it] != '.' }
                (range.start == 0 || BEFORE_HANDLE.matchesAt(text, range.start - 1)) && (next == null || !HANDLE_LETTER.matchesAt(text, next))
            }
    }.sortedBy(MentionRange::start)
    // A shorter handle can be the start of a longer one.
    return found.filterIndexed { index, range -> index == 0 || range.start >= found[index - 1].end }
}

/** Keeps mentions that were picked in one piece: the cursor steps over them from their edges, whichever way the text runs, and deleting a part of one deletes all of it, as a part of a handle names nobody. */
internal fun TextFieldValue.withWholeMentions(before: TextFieldValue, mentions: List<Mention>): TextFieldValue {
    val ranges = mentionRanges(before.text, mentions)
    if (ranges.isEmpty() || !selection.collapsed) return this
    val cursor = selection.start
    if (text == before.text) {
        val range = ranges.find { cursor > it.start && cursor < it.end } ?: return this
        val from = before.selection.takeIf { it.collapsed }?.start
        val crossesForward = from == range.start || from != range.end && cursor - range.start >= range.end - cursor
        return copy(selection = TextRange(if (crossesForward) range.end else range.start))
    }
    // What went is what follows the cursor, whichever key or selection deleted it.
    val deleted = before.text.length - text.length
    if (deleted <= 0 || text != before.text.removeRange(cursor, minOf(cursor + deleted, before.text.length))) return this
    val touched = ranges.filter { it.start < cursor + deleted && it.end > cursor }
    if (touched.isEmpty()) return this
    val start = minOf(cursor, touched.first().start)
    return TextFieldValue(before.text.removeRange(start, maxOf(cursor + deleted, touched.last().end)), TextRange(start))
}
