package org.opentubex.app

import android.graphics.Point
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.MotionEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import android.view.accessibility.AccessibilityWindowInfo
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.Configurator
import androidx.test.uiautomator.UiDevice

/**
 * What is on screen, as the accessibility tree tells it, and real touches on it. So a test finds only what a screen
 * reader finds as well, also in dialogs of the system. Controls go by the text or the label that they have in the
 * language of the app, as [label] returns it.
 */
internal class Screen {
    /** A control or a text, as it was at one moment. */
    class Element(private val node: AccessibilityNodeInfo, val parent: Element?, private val index: Int, val isKey: Boolean) {
        val text: String? = node.text?.toString()
        val label: String? = node.contentDescription?.toString()
        val app: String? = node.packageName?.toString()
        val isEnabled = node.isEnabled
        val isSelected = node.isSelected
        val isFocused = node.isFocused
        val isChecked @Suppress("DEPRECATION") get() = node.isChecked
        val isClickable = node.isClickable
        val isScrollable = node.isScrollable
        val isEditable = node.isEditable
        val bounds = Rect().also(node::getBoundsInScreen)
        val center get() = Point(bounds.centerX(), bounds.centerY())

        /** What takes the touch: the element, or the control that it is a part of. Compose says of a selected tab that it takes no click. */
        val control: Element? get() = generateSequence(this, Element::parent).firstOrNull { it.isClickable || it.isSelected }

        /** The input field that it is or names. */
        val field: Element? get() = generateSequence(this, Element::parent).firstOrNull(Element::isEditable)

        /** Whether there is more of a list. */
        fun canScroll(forward: Boolean) = (if (forward) AccessibilityAction.ACTION_SCROLL_FORWARD else AccessibilityAction.ACTION_SCROLL_BACKWARD) in node.actionList

        fun isNamed(name: String) = !isKey && (text == name || label == name)
        fun isIn(other: Element) = generateSequence(this, Element::parent).any { it === other }
        fun isAfter(other: Element) = index > other.index
        fun perform(action: Int, arguments: Bundle? = null) = node.performAction(action, arguments)

        override fun toString() = listOfNotNull(
            text?.let { "\"$it\"" }, label?.let { "($it)" }, "button".takeIf { isClickable }, "list".takeIf { isScrollable }, "off".takeIf { !isEnabled }, "selected".takeIf { isSelected }, "focused".takeIf { isFocused }, bounds.toShortString(),
        ).joinToString(" ")

        val depth: Int get() = generateSequence(parent, Element::parent).count()
    }

    private val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
    private val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
    val width get() = device.displayWidth
    val height get() = device.displayHeight

    init {
        // A video that plays, or anything else that moves, never lets the screen get idle. What the tests wait for is a state.
        Configurator.getInstance().waitForIdleTimeout = 0
    }

    // Reading

    /** Everything on screen, also the keys of the keyboard, which no name finds. What comes later mostly lies above. */
    fun elements(): List<Element> {
        val deadline = SystemClock.uptimeMillis() + TURN_MS
        while (true) {
            val found = read()
            // While the display turns, Android scales what it tells, so touches would miss everything.
            val isTurning = found.any { it.parent == null && it.bounds.width() > width && it.bounds.height() > height }
            if (!isTurning || SystemClock.uptimeMillis() > deadline) return found
            SystemClock.sleep(POLL_MS)
        }
    }

    private fun read(): List<Element> {
        // Compose tells about changes a little late, and Android keeps what it was told.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) automation.clearCache()
        val found = ArrayList<Element>()
        fun add(node: AccessibilityNodeInfo, parent: Element?, isKey: Boolean) {
            val element = Element(node, parent, found.size, isKey).also(found::add)
            for (index in 0 until node.childCount) node.getChild(index)?.takeIf { it.isVisibleToUser }?.let { add(it, element, isKey) }
        }
        for (window in automation.windows.sortedBy { it.layer }) window.root?.let { add(it, null, isKey = window.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD) }
        return found
    }

    fun isShown(name: String) = elements().any { it.isNamed(name) }

    val isKeyboardShown get() = elements().any(Element::isKey)

    /** Waits until something with this text or label shows. */
    fun waitFor(name: String, timeoutMs: Long = TIMEOUT_MS): Element = waitFor("\"$name\"", timeoutMs) { it.isNamed(name) }

    fun waitFor(what: String, timeoutMs: Long = TIMEOUT_MS, matches: (Element) -> Boolean): Element =
        poll(timeoutMs) { elements -> elements.find(matches) } ?: fail("$what does not show")

    fun waitUntilGone(name: String, timeoutMs: Long = TIMEOUT_MS) {
        poll(timeoutMs) { elements -> elements.none { it.isNamed(name) }.takeIf { it } } ?: fail("\"$name\" still shows")
    }

    /** Waits until something with this text or label shows and no longer moves, at [place] if that is given. */
    fun waitForRest(name: String, place: Rect? = null): Element {
        var last: Rect? = null
        var since = 0L
        return poll(TIMEOUT_MS) { elements ->
            val element = elements.find { it.isNamed(name) }
            if (element?.bounds != last) since = SystemClock.uptimeMillis()
            last = element?.bounds
            element?.takeIf { SystemClock.uptimeMillis() - since >= REST_MS && (place == null || it.bounds == place) }
        } ?: fail("\"$name\" does not come to rest${if (place == null) "" else " at $place, but at $last"}")
    }

    private fun <T : Any> poll(timeoutMs: Long, find: (List<Element>) -> T?): T? {
        val deadline = SystemClock.uptimeMillis() + timeoutMs
        while (true) {
            find(elements())?.let { return it }
            if (SystemClock.uptimeMillis() > deadline) return null
            SystemClock.sleep(POLL_MS)
        }
    }

    private fun fail(message: String): Nothing =
        throw AssertionError("$message. On screen: ${elements().filter { it.app != SYSTEM_UI && !it.isKey }.mapNotNull { it.text ?: it.label }.distinct().joinToString(" | ")}")

    // Touching

    /** Taps a control once it is there, enabled, at rest and not covered. [within] tells apart several with one name. */
    fun click(name: String, within: ((Element) -> Boolean)? = null) = tap(control(name, within).center)

    fun longClick(name: String, within: ((Element) -> Boolean)? = null) {
        val center = control(name, within).center
        press(center, center, moveMs = 0, holdMs = LONG_PRESS_MS)
    }

    private fun control(name: String, within: ((Element) -> Boolean)?): Element {
        var problem = "does not show"
        var last: Rect? = null
        return poll(TIMEOUT_MS) { elements ->
            val controls = elements.filter { it.isNamed(name) }.mapNotNull(Element::control).distinct()
                .filter { within == null || generateSequence(it, Element::parent).any(within) }
            val control = controls.singleOrNull()
            val cover = control?.let { cover(it, elements) }
            problem = when {
                controls.isEmpty() -> if (elements.any { it.isNamed(name) }) "is no control" else "does not show"
                control == null -> "names ${controls.size} controls"
                !control.isEnabled -> "is disabled"
                cover != null -> "is covered by $cover"
                control.bounds != last -> "moves"
                else -> return@poll control
            }
            last = control?.bounds
            null
        } ?: fail("\"$name\" $problem")
    }

    /** The control that would get a tap instead, such as one of the bars over the end of a list. */
    private fun cover(control: Element, elements: List<Element>): Element? = control.center.let { center ->
        elements.find { it.isClickable && it.isAfter(control) && !it.isIn(control) && it.bounds.contains(center.x, center.y) }
    }

    /** Swipes through the largest list until something with this name shows in full and at rest, at its end also back to its start. */
    fun scrollTo(name: String, forward: Boolean = true, within: (Element) -> Boolean = { true }): Element {
        waitFor("\"$name\" or a list") { it.isNamed(name) || it.isScrollable }
        val start = SystemClock.uptimeMillis()
        // Some lists have no end.
        val deadline = start + SCROLL_MS
        var direction = forward
        var last: Pair<Rect, Rect>? = null
        while (true) {
            if (SystemClock.uptimeMillis() > deadline) fail("\"$name\" does not show in the list")
            val elements = elements()
            val list = elements.filter(Element::isScrollable).maxByOrNull { it.bounds.width() * it.bounds.height() }
            if (list == null) {
                // All of it fits, or the page still loads.
                elements.find { it.isNamed(name) && within(it) }?.let { return it }
                if (SystemClock.uptimeMillis() > start + TIMEOUT_MS) fail("\"$name\" does not show")
                SystemClock.sleep(POLL_MS)
                continue
            }
            // Rows at the edge of the list only show in part, or below a bar.
            val area = Rect(list.bounds).apply { inset(0, height() / 4) }
            val found = elements.find { it.isNamed(name) && it.isIn(list) && within(it) }
            if (found != null && area.contains(found.center.x, found.center.y)) {
                // A keyboard that opens makes the list smaller.
                val place = found.bounds to list.bounds
                if (place == last) return found
                last = place
                SystemClock.sleep(POLL_MS)
                continue
            }
            val goesForward = if (found == null) direction else found.center.y > area.centerY()
            if (!list.canScroll(goesForward)) {
                if (found != null) return found
                if (direction != forward) fail("The list has no \"$name\"")
                direction = !forward
                continue
            }
            // A row that already shows in part must not pass by.
            val (from, to) = if (found == null) area.bottom to area.top else area.bottom to area.centerY()
            if (goesForward) swipe(Point(area.centerX(), from), Point(area.centerX(), to)) else swipe(Point(area.centerX(), to), Point(area.centerX(), from))
            // A busy device tells a little later where the rows are now.
            val before = list.contents(elements)
            poll(SETTLE_MS) { next -> next.find { it.isScrollable && it.bounds == list.bounds }?.takeIf { it.contents(next) != before } }
        }
    }

    private fun Element.contents(elements: List<Element>) = elements.filter { it.isIn(this) }.map(Element::toString)

    fun tap(at: Point) = press(at, at, moveMs = 0, holdMs = TAP_MS)

    /** Moves a finger, which rests before it leaves, so that nothing goes on moving. */
    fun swipe(from: Point, to: Point) = press(from, to, moveMs = SWIPE_MS, holdMs = REST_MS)

    /** A finger that stays on the screen while [action] runs, for what shows until it leaves. */
    fun hold(at: Point, action: InjectedFinger.() -> Unit) = InjectedFinger(at).run { try { action() } finally { leave() } }

    /** Holds a finger on what is at [from] before it moves, which picks up what can be dragged. */
    fun drag(from: Point, to: Point) = press(from, to, moveMs = SWIPE_MS * 2, holdMs = REST_MS, waitMs = LONG_PRESS_MS)

    private fun press(from: Point, to: Point, moveMs: Long, holdMs: Long, waitMs: Long = 0) {
        val down = SystemClock.uptimeMillis()
        val wholeMs = waitMs + moveMs + holdMs
        // The app must not take what a busy device adds for a part of the gesture: a tap that lasts too long is none.
        fun send(action: Int, part: Float, passedMs: Long, waits: Boolean = true) {
            val event = DeviceTestHelper.touchEvent(down, down + passedMs.coerceAtMost(wholeMs), action, from.x + (to.x - from.x) * part, from.y + (to.y - from.y) * part)
            automation.injectInputEvent(event, waits)
            event.recycle()
        }
        // A busy app takes so long for the touch that a tap which waits for it becomes a long press.
        send(MotionEvent.ACTION_DOWN, 0f, 0, waits = holdMs != TAP_MS)
        // Android holds back the first touch until no window moves any more.
        val start = SystemClock.uptimeMillis()
        // A busy device can take longer for one step than the whole way should.
        var part = if (moveMs > 0) 0f else 1f
        while (true) {
            val passed = SystemClock.uptimeMillis() - start
            if (part == 1f && passed >= wholeMs) break
            SystemClock.sleep(8)
            if (moveMs == 0L || passed <= waitMs) continue
            part = ((passed - waitMs).toFloat() / moveMs).coerceAtMost(1f)
            send(MotionEvent.ACTION_MOVE, part, passed)
        }
        // A busy app would get the release before it has noticed how long the finger is down already.
        if (holdMs == LONG_PRESS_MS) repeat(3) {
            onMain {}
            SystemClock.sleep(8)
        }
        send(MotionEvent.ACTION_UP, 1f, wholeMs)
    }

    /** Replaces the text of a field, which goes by its label or placeholder. */
    fun type(field: String, text: String) {
        write(field, text, isFocused = true)
    }

    /** Like [type], but without the keyboard, which moves the buttons of a sheet while it opens. */
    fun fill(field: String, text: String) = write(field, text, isFocused = false)

    private fun write(field: String, text: String, isFocused: Boolean) {
        val input = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) }
        // Refused while the field is not there any more, such as when the page moves.
        waitFor("A field \"$field\" that takes text") { element ->
            val target = element.takeIf { it.isNamed(field) }?.field?.takeIf(Element::isEnabled) ?: return@waitFor false
            if (isFocused) target.perform(AccessibilityNodeInfo.ACTION_FOCUS)
            target.perform(AccessibilityNodeInfo.ACTION_SET_TEXT, input)
        }
    }

    /** The system's Back button or gesture. */
    fun back() = pressKey(android.view.KeyEvent.KEYCODE_BACK)

    fun pressKey(code: Int) {
        device.pressKeyCode(code)
    }

    /** The tree for a failure report. */
    fun describe() = elements().filter { !it.isKey && (it.text != null || it.label != null || it.isClickable || it.isScrollable) }.joinToString("\n") { "  ".repeat(it.depth) + it }

    private companion object {
        const val TIMEOUT_MS = 30_000L
        const val SCROLL_MS = 120_000L
        const val SETTLE_MS = 2_000L
        const val POLL_MS = 100L
        const val TURN_MS = 10_000L
        const val TAP_MS = 60L
        const val LONG_PRESS_MS = 900L
        const val SWIPE_MS = 400L
        const val REST_MS = 200L
        const val SYSTEM_UI = "com.android.systemui"
    }
}
