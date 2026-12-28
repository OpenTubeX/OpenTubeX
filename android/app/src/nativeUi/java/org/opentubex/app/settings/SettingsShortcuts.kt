package org.opentubex.app.settings

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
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
import androidx.compose.ui.input.key.utf16CodePoint
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.t
import org.opentubex.app.design.*
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.shell.PromptButton
import org.opentubex.app.shell.keys.Shortcuts

private const val PROMPT = "KeyboardShortcutPrompt"
private const val VIM_PREFIX = "APP.VIM."
/** Vim-style shortcuts are sequences of up to two keys, of which the second follows within this time. */
private const val SEQUENCE_STEPS = 2
private const val SEQUENCE_TIMEOUT_MS = 1000L
private val COLUMN_WIDTH = 500.dp
private val SECTION_GAP = 30.dp

@Serializable
private data class ShortcutQuery(val query: String)

@Immutable
@Serializable
private class ShortcutList(val isDefault: Boolean, val sections: List<ShortcutSection>)

@Immutable
@Serializable
private class ShortcutSection(val column: Int, val title: String, val hint: String? = null, val shortcuts: List<ShortcutAction>)

@Immutable
@Serializable
private class ShortcutAction(val label: String, val bindings: List<ShortcutBinding>)

@Immutable
@Serializable
private class ShortcutBinding(val path: String, val text: String, val editable: Boolean, val modified: Boolean)

@Serializable
private class PressedKey(val key: String, val ctrlKey: Boolean, val altKey: Boolean, val shiftKey: Boolean, val metaKey: Boolean)

@Serializable
private class NamedKey(val shortcut: String, val text: String)

@Serializable
private class AssignInput(val path: String, val steps: List<String>? = null, val reassigned: List<String> = emptyList())

@Serializable
private class ShortcutConflict(val shortcut: String, val canReassign: Boolean, val paths: List<String>, val message: String)

/** The shortcuts of a keyboard, which can be recorded anew. */
@Composable
internal fun ShortcutsPage() {
    val actions = LocalSettingsScope.current.actions
    var query by remember { mutableStateOf("") }
    var recording by remember { mutableStateOf<String?>(null) }
    val record = { path: String, isOn: Boolean -> recording = if (isOn) path else recording.takeIf { it != path } }
    val state = rememberSlice<ShortcutQuery, ShortcutList>("settings.shortcuts", ShortcutQuery(rememberSettled(query).value)).value
    if (state == null) return Box(Modifier.fillMaxSize(), Alignment.Center) { FtLoader() }
    val list = rememberLazyListState()
    val isNarrow = Otx.window.isNarrow
    Column(Modifier.fillMaxSize().imePadding(), horizontalAlignment = Alignment.CenterHorizontally) {
        val hint = @Composable { modifier: Modifier -> Box(modifier) { MarkedLabel(t("$PROMPT.Edit Hint"), Otx.type.plain, marks = RowMarks(listOf("keyboardShortcuts"), isChanged = false) {}) } }
        val reset = @Composable { modifier: Modifier -> FtButton(t("$PROMPT.Reset to Defaults"), { actions.run { tell("settings.resetShortcuts") } }, modifier.padding(5.dp), icon = "arrow-rotate-left", variant = ButtonVariant.Outlined, enabled = !state.isDefault) }
        val search = @Composable { modifier: Modifier ->
            FtTextField(query, { query = it }, t("Search Bar.Search"), modifier.height(36.dp), FieldVariant.Rounded, t("Form Inputs.Search Text Hint"), "magnifying-glass", clearable = true)
        }
        // It stays above the scrolling shortcuts.
        val space = Modifier.fillMaxWidth().padding(start = 20.dp, top = 28.dp, end = 20.dp, bottom = 24.dp)
        if (isNarrow) {
            Column(space, Arrangement.spacedBy(16.dp)) {
                hint(Modifier)
                reset(Modifier.fillMaxWidth())
                search(Modifier.fillMaxWidth())
            }
        } else {
            Row(space, Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
                hint(Modifier.weight(1f))
                reset(Modifier)
                search(Modifier.width(240.dp))
            }
        }
        val columns = remember(state) { state.sections.groupBy { it.column }.toSortedMap().values.toList() }
        val hasColumns = columns.size > 1 && Otx.window.width - 40.dp >= COLUMN_WIDTH * 2 + SECTION_GAP
        LazyColumn(
            Modifier.fillMaxSize().ftScrollbar(list), list, PaddingValues(20.dp, 0.dp, 20.dp, 16.dp + LocalPageInsets.current.calculateBottomPadding()),
            verticalArrangement = Arrangement.spacedBy(SECTION_GAP), horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            if (hasColumns) item("columns") {
                Row(Modifier.fillMaxWidth(), Arrangement.SpaceEvenly) {
                    columns.forEachIndexed { index, sections ->
                        Column(Modifier.padding(end = if (index == 0) SECTION_GAP else 0.dp).width(COLUMN_WIDTH), Arrangement.spacedBy(SECTION_GAP)) {
                            for (section in sections) key(section.title) { Section(section, recording, record) }
                        }
                    }
                }
            }
            else if (state.sections.isEmpty()) item("empty") { Text(t("CommandPalette.No Results"), color = Otx.colors.textSecondary, style = Otx.type.plain) }
            else items(if (isNarrow) state.sections else columns.flatten(), { it.title }, { "section" }) { section -> Section(section, recording, record) }
        }
    }
}

/** @param recording the path of the shortcut that takes the next keys, which [onRecord] changes */
@Composable
private fun Section(section: ShortcutSection, recording: String?, onRecord: (path: String, isOn: Boolean) -> Unit) = Column(Modifier.widthIn(max = COLUMN_WIDTH)) {
    val isNarrow = Otx.window.isNarrow
    Text(section.title, Modifier.padding(vertical = 5.dp).semantics { heading() }, style = Otx.type.plain.copy(fontSize = 20.sp, lineHeight = 26.sp, fontWeight = FontWeight.Bold))
    section.hint?.let { Text(it, Modifier.padding(bottom = 8.dp), Otx.colors.textSecondary, style = Otx.type.plainSmall) }
    section.shortcuts.forEachIndexed { index, action ->
        if (index > 0) HorizontalDivider(thickness = lineWidth(), color = shortcutLine())
        Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), Arrangement.spacedBy(if (isNarrow) 16.dp else 32.dp), Alignment.CenterVertically) {
            Text(action.label, if (isNarrow) Modifier.weight(1f) else Modifier.width(300.dp), style = Otx.type.plain)
            FlowRow(if (isNarrow) Modifier.width(98.dp) else Modifier.weight(1f), Arrangement.spacedBy(6.4.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                for (binding in action.bindings) BindingButton(action.label, binding, recording == binding.path) { onRecord(binding.path, it) }
            }
        }
    }
}

@Composable
private fun shortcutLine() = Otx.colors.token("primary-shadow-color", Otx.colors.divider)

@Composable
private fun shortcutStyle() = Otx.type.plain.copy(fontFamily = FontFamily.Monospace, lineHeight = 18.7.sp)

/** The names of keys start with capitals. */
private val KEY_START = Regex("""(?<![\p{L}\p{N}])\p{L}""")

private val ShortcutBinding.name: String get() = text.replace(KEY_START) { it.value.uppercase() }

@Composable
private fun BindingButton(action: String, binding: ShortcutBinding, isRecording: Boolean, onRecord: (Boolean) -> Unit) = Row(verticalAlignment = Alignment.CenterVertically) {
    val scope = LocalSettingsScope.current
    if (!binding.editable) return@Row Text(binding.name, Modifier.padding(horizontal = 9.6.dp, vertical = 5.6.dp), style = shortcutStyle())
    val button = remember { FocusRequester() }
    var takesFocus by remember { mutableStateOf(false) }
    if (isRecording) {
        Recorder(binding, { takesFocus = true }, { onRecord(false) }) { steps ->
            onRecord(false)
            scope.assign("settings.assignShortcut", AssignInput(binding.path, steps))
        }
    } else {
        val label = t("$PROMPT.Change Shortcut", "action" to action)
        if (takesFocus) LaunchedEffect(Unit) {
            button.requestFocus()
            takesFocus = false
        }
        val interactions = remember { MutableInteractionSource() }
        val shape = Otx.shapes.small
        // It is lower than a touch target, which reaches beyond it.
        Text(
            binding.name,
            Modifier.focusRequester(button).focusRing(interactions, 8.dp * Otx.shapes.roundness).cardBackground(shape).border(lineWidth(1.dp), if (binding.modified) Otx.colors.accent else shortcutLine(), shape)
                .clickable(interactions, ripple(color = Otx.colors.text), role = Role.Button) { onRecord(true) }
                .semantics { contentDescription = "$label: ${binding.text}" }.padding(9.6.dp + lineWidth(1.dp), 5.6.dp + lineWidth(1.dp)),
            textAlign = TextAlign.Center, style = shortcutStyle(),
        )
    }
    if (binding.modified) FtIconButton("arrow-rotate-left", t("$PROMPT.Reset Shortcut", "action" to action), { scope.assign("settings.resetShortcut", AssignInput(binding.path)) }, iconSize = 16.dp)
}

private fun SettingsScope.assign(method: String, input: AssignInput): Unit = actions.run {
    val conflict = Core.call<AssignInput, ShortcutConflict?>(method, input) ?: return@run
    val undo = PromptButton(t("Undo"), "arrow-rotate-left")
    overlays.prompt(
        title = t("$PROMPT.Shortcut Already Assigned"), message = conflict.message,
        buttons = if (!conflict.canReassign) listOf(undo) else listOf(
            PromptButton(t("$PROMPT.Reassign"), "keyboard", destructive = true) { assign(method, AssignInput(input.path, input.steps, conflict.paths)) }, undo,
        ),
    )
}

/**
 * Takes the next keys as the new shortcut. Escape gives up, and Backspace and Delete unassign it.
 *
 * @param onKeepsFocus called before the others, unless it ends because something else has the focus
 */
@Composable
private fun Recorder(binding: ShortcutBinding, onKeepsFocus: () -> Unit, onCancel: () -> Unit, onDone: (List<String>) -> Unit) {
    val actions = LocalSettingsScope.current.actions
    val focus = remember { FocusRequester() }
    val steps = remember { mutableStateListOf<NamedKey>() }
    var hadFocus by remember { mutableStateOf(false) }
    // It also loses the focus when it goes, which is no other answer then.
    var isDone by remember { mutableStateOf(false) }
    val isSequence = binding.path.startsWith(VIM_PREFIX)
    fun end(answer: () -> Unit) {
        if (isDone) return
        isDone = true
        if (hadFocus) onKeepsFocus()
        answer()
    }
    // The core tells the names of the keys, which a recording that ends still waits for.
    var unnamed by remember { mutableIntStateOf(0) }
    var isEnding by remember { mutableStateOf(false) }
    fun finish() {
        isEnding = true
        if (unnamed == 0) if (steps.isEmpty()) end(onCancel) else end { onDone(steps.map { it.shortcut }) }
    }
    fun add(pressed: PressedKey) {
        if (isEnding || steps.size + unnamed >= if (isSequence) SEQUENCE_STEPS else 1) return
        fun settle() {
            unnamed--
            if (isEnding) finish()
        }
        unnamed++
        actions.run(::settle) {
            Core.call<PressedKey, NamedKey?>("settings.shortcutOfKey", pressed)?.let(steps::add)
            settle()
        }
    }
    DisposableEffect(Unit) {
        Shortcuts.isRecording = true
        onDispose { Shortcuts.isRecording = false }
    }
    LaunchedEffect(Unit) { focus.requestFocus() }
    LaunchedEffect(steps.size) {
        if (steps.isEmpty()) return@LaunchedEffect
        if (isSequence && steps.size < SEQUENCE_STEPS) delay(SEQUENCE_TIMEOUT_MS)
        finish()
    }
    Box(
        Modifier.focusRequester(focus)
            .onFocusChanged { state ->
                // Leaving after the first key of a sequence keeps that key alone.
                val leaves = hadFocus && !state.isFocused
                hadFocus = state.isFocused
                if (leaves) finish()
            }
            .onPreviewKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent true
                when {
                    event.key == Key.Escape || event.key == Key.Back -> end(onCancel)
                    event.key == Key.Backspace || event.key == Key.Delete -> end { onDone(emptyList()) }
                    event.key == Key.Enter && steps.size + unnamed > 0 -> finish()
                    event.nativeKeyEvent.repeatCount == 0 -> event.toPressedKey()?.let(::add)
                }
                true
            }
            .focusable()
            .cardBackground(Otx.shapes.full).padding(horizontal = 16.dp, vertical = 12.dp),
    ) {
        Text(if (steps.isEmpty()) t("$PROMPT.Press Shortcut") else steps.joinToString(" ") { it.text } + " …", color = Otx.colors.primary, style = Otx.type.label)
    }
}

/** The names that browsers give to the keys that type nothing. */
private val KEY_NAMES = mapOf(
    Key.DirectionUp to "ArrowUp", Key.DirectionDown to "ArrowDown", Key.DirectionLeft to "ArrowLeft", Key.DirectionRight to "ArrowRight",
    Key.PageUp to "PageUp", Key.PageDown to "PageDown", Key.MoveHome to "Home", Key.MoveEnd to "End", Key.Enter to "Enter", Key.NumPadEnter to "Enter",
    Key.Tab to "Tab", Key.Spacebar to " ", Key.Insert to "Insert",
    Key.F1 to "F1", Key.F2 to "F2", Key.F3 to "F3", Key.F4 to "F4", Key.F5 to "F5", Key.F6 to "F6",
    Key.F7 to "F7", Key.F8 to "F8", Key.F9 to "F9", Key.F10 to "F10", Key.F11 to "F11", Key.F12 to "F12",
)

private fun KeyEvent.toPressedKey(): PressedKey? {
    // With Ctrl or Alt a key types nothing, but the shortcut is still about its letter.
    val typed = utf16CodePoint.takeIf { it > ' '.code } ?: nativeKeyEvent.getUnicodeChar(nativeKeyEvent.metaState and android.view.KeyEvent.META_SHIFT_MASK)
    val name = KEY_NAMES[key] ?: typed.takeIf { it > ' '.code }?.let { String(Character.toChars(it)) } ?: return null
    return PressedKey(name, isCtrlPressed, isAltPressed, isShiftPressed, isMetaPressed)
}
