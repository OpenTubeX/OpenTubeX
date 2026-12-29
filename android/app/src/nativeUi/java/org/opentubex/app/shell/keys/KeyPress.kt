package org.opentubex.app.shell.keys

import android.view.KeyEvent

/** Keys that need Shift on most keyboards. Shortcuts with them do not have to name it. */
private val IMPLICIT_SHIFT_KEYS = "!\"#$%&'()*:;<>?@^_{|}".map(Char::toString).toSet() + "plus"
private val RANGE = Regex("^(\\d)(?:\\.\\.|-)(\\d)$")

/** The names that shared code has for keys without a character, as in a web page's key events. */
private val NAMED_KEYS = mapOf(
    KeyEvent.KEYCODE_TAB to "tab",
    KeyEvent.KEYCODE_SPACE to "space",
    KeyEvent.KEYCODE_ENTER to "enter",
    KeyEvent.KEYCODE_NUMPAD_ENTER to "enter",
    KeyEvent.KEYCODE_ESCAPE to "escape",
    KeyEvent.KEYCODE_DEL to "backspace",
    KeyEvent.KEYCODE_FORWARD_DEL to "delete",
    KeyEvent.KEYCODE_DPAD_LEFT to "arrowleft",
    KeyEvent.KEYCODE_DPAD_RIGHT to "arrowright",
    KeyEvent.KEYCODE_DPAD_UP to "arrowup",
    KeyEvent.KEYCODE_DPAD_DOWN to "arrowdown",
    KeyEvent.KEYCODE_MOVE_HOME to "home",
    KeyEvent.KEYCODE_MOVE_END to "end",
    KeyEvent.KEYCODE_PAGE_UP to "pageup",
    KeyEvent.KEYCODE_PAGE_DOWN to "pagedown",
    KeyEvent.KEYCODE_INSERT to "insert",
) + (KeyEvent.KEYCODE_F1..KeyEvent.KEYCODE_F12).associateWith { "f${it - KeyEvent.KEYCODE_F1 + 1}" }

/**
 * A key as shortcuts name it, see src/renderer/helpers/keyboardShortcuts.js.
 *
 * @param key what it types, in lowercase, or its name
 * @param physicalKey the letter or digit at its place on the keyboard, which other layouts keep shortcuts with
 */
internal class KeyPress(
    val key: String,
    private val physicalKey: String = "",
    val ctrl: Boolean = false,
    val alt: Boolean = false,
    val shift: Boolean = false,
    val meta: Boolean = false,
) {
    fun matches(shortcut: String): Boolean {
        // Sequences take more than one press.
        if (shortcut.isEmpty() || ' ' in shortcut) return false
        val parts = shortcut.lowercase().split('+')
        val name = parts.last().ifEmpty { "plus" }
        val modifiers = parts.dropLast(1)
        val wantsShift = "shift" in modifiers
        val usesControl = when {
            "ctrl" in modifiers || "control" in modifiers -> ctrl && !meta
            "cmd" in modifiers -> meta && !ctrl
            else -> !ctrl && !meta
        }
        if (!usesControl || alt != ("alt" in modifiers || "option" in modifiers)) return false
        if (wantsShift && !shift || shift && !wantsShift && name !in IMPLICIT_SHIFT_KEYS) return false
        RANGE.find(name)?.destructured?.let { (from, to) -> return key.length == 1 && key in from..to }
        return key == name || physicalKey == name
    }

    companion object {
        /** Null for modifiers, which are part of the next key. */
        fun of(event: KeyEvent): KeyPress? {
            if (KeyEvent.isModifierKey(event.keyCode) || event.keyCode == KeyEvent.KEYCODE_CAPS_LOCK) return null
            val modifiers = KeyEvent.META_CTRL_MASK or KeyEvent.META_ALT_MASK or KeyEvent.META_META_MASK
            val key = NAMED_KEYS[event.keyCode]
                ?: event.getUnicodeChar(event.metaState and modifiers.inv()).takeIf { it > 0 }?.toChar()?.lowercase()?.let { if (it == "+") "plus" else it }
                ?: return null
            val physicalKey = when (event.keyCode) {
                in KeyEvent.KEYCODE_A..KeyEvent.KEYCODE_Z -> ('a' + (event.keyCode - KeyEvent.KEYCODE_A)).toString()
                in KeyEvent.KEYCODE_0..KeyEvent.KEYCODE_9 -> ('0' + (event.keyCode - KeyEvent.KEYCODE_0)).toString()
                else -> ""
            }
            return KeyPress(key, physicalKey, event.isCtrlPressed, event.isAltPressed, event.isShiftPressed, event.isMetaPressed)
        }
    }
}

internal enum class SequenceMatch { Complete, Prefix }

/** Whether the presses, the last one just now, complete the shortcut or begin its sequence. */
internal fun matchSequence(presses: List<KeyPress>, shortcut: String): SequenceMatch? {
    val steps = shortcut.split(' ').filter(String::isNotEmpty)
    if (presses.isEmpty() || presses.size > steps.size) return null
    if (!presses.withIndex().all { (index, press) -> press.matches(steps[index]) }) return null
    return if (presses.size == steps.size) SequenceMatch.Complete else SequenceMatch.Prefix
}
