package org.opentubex.app.shell.tabs

/**
 * Like browsers, closing a tab that the user reached from the page that opened
 * it, or from another tab that page opened, goes on to the next tab that page
 * opened, and back to the page after the last one. A port of src/tabCloseFocus.js.
 *
 * @param activationHistory most recently active first
 * @param isSelectable which tabs can replace the closing one
 * @param isClosing which tabs close along with it
 * @return null when the closing tab was not reached from its opener's tabs, or none of them is left
 */
fun findOpenerReplacement(
    tabs: List<Tab>,
    tabId: String,
    activationHistory: List<String>,
    isSelectable: (Tab) -> Boolean,
    isClosing: (String) -> Boolean = { false },
): String? {
    val index = tabs.indexOfFirst { it.id == tabId }
    val opener = tabs.getOrNull(index)?.placementOpenerTabId ?: return null
    // Tabs that closed since are skipped, so a tab selected because another one
    // closed continues from where that one came from.
    val previous = activationHistory.firstNotNullOfOrNull { id -> if (id == tabId || isClosing(id)) null else tabs.find { it.id == id } }
    if (previous == null || (previous.id != opener && previous.placementOpenerTabId != opener)) return null

    fun isSibling(tab: Tab) = tab.id != tabId && tab.placementOpenerTabId == opener && isSelectable(tab)
    val sibling = tabs.drop(index + 1).find(::isSibling) ?: tabs.take(index).findLast(::isSibling)
    return sibling?.id ?: tabs.find { it.id == opener && it.id != tabId && isSelectable(it) }?.id
}

/**
 * The tab to select instead of one that closes or unloads.
 *
 * @param focus the `tabCloseFocus` setting
 * @param skipUnloaded leaves out tabs that would have to load again
 */
fun findReplacement(
    tabs: List<Tab>,
    tabId: String,
    focus: String,
    activationHistory: List<String>,
    skipUnloaded: Boolean = false,
    excluded: Set<String> = emptySet(),
): String? {
    val index = tabs.indexOfFirst { it.id == tabId }
    if (index == -1) return null
    fun isSelectable(tab: Tab) = tab.id != tabId && tab.id !in excluded && (!skipUnloaded || !tab.isUnloaded)
    val before = tabs.take(index).asReversed()
    val after = tabs.drop(index + 1)
    if (focus != "previousTab" && focus != "nextTab") {
        findOpenerReplacement(tabs, tabId, activationHistory, ::isSelectable) { it in excluded }?.let { return it }
        val recent = activationHistory.firstNotNullOfOrNull { id -> tabs.find { it.id == id && isSelectable(it) } }
        return (recent ?: after.find(::isSelectable) ?: before.find(::isSelectable))?.id
    }
    val (preferredSide, otherSide) = if (focus == "nextTab") after to before else before to after
    val preferred = preferredSide.find(::isSelectable)
    val fallback = otherSide.find(::isSelectable)
    // Prefer a loaded opposite neighbor, but never skip over the nearest tab on
    // the configured side to find a more distant loaded tab.
    if (preferred?.load != TabLoad.Loaded && fallback?.load == TabLoad.Loaded) return fallback.id
    return (preferred ?: fallback)?.id
}

/** Like desktop, a tab that is already loaded when there is one, so closing never loads another tab needlessly. */
fun TabSession.replacementFor(tabId: String, focus: String, activationHistory: List<String>, excluded: Set<String> = emptySet()): String? =
    findReplacement(tabs, tabId, focus, activationHistory, skipUnloaded = true, excluded = excluded)
        ?: findReplacement(tabs, tabId, focus, activationHistory, excluded = excluded)
