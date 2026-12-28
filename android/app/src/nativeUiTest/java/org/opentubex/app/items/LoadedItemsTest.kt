package org.opentubex.app.items

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test
import org.opentubex.app.model.ListItem

class LoadedItemsTest {
    private fun items(range: IntRange) = range.map { ListItem(key = "v$it", type = "video") }

    @Test
    fun readsEntriesOfTheLoadedPartsOnly() {
        val loaded = LoadedItems.EMPTY.with(1, items(100..199), 250, keep = 0..1)
        assertNull(loaded[99])
        assertEquals("v100", loaded[100]?.key)
        assertNull(loaded[200])
    }

    /** A new entry at the top moves the others down, and the parts of the list learn that one after the other. */
    @Test
    fun keysStayUniqueWhileOnlyOnePartIsUpdated() {
        val before = LoadedItems.EMPTY.with(0, items(0..99), 200, keep = 0..1).with(1, items(100..199), 200, keep = 0..1)
        val shifted = listOf(ListItem(key = "new", type = "video")) + items(0..98)
        for (parts in listOf(before.with(0, shifted, 201, 0..1), before.with(1, items(99..198), 201, 0..1))) {
            val keys = (0 until 200).map { parts.key(it) }
            assertEquals(keys.size, keys.toSet().size)
        }
    }

    @Test
    fun forgetsPartsFarFromTheScreen() {
        var loaded = LoadedItems.EMPTY
        for (page in 0..9) loaded = loaded.with(page, items(page * 100 until (page + 1) * 100), 1000, keep = page..page)
        assertNull(loaded[0])
        assertEquals("v750", loaded[750]?.key)
    }

    /** Cards are only drawn anew for entries that changed. */
    @Test
    fun keepsTheObjectsOfUnchangedEntries() {
        val before = LoadedItems.EMPTY.with(0, items(0..9), 10, keep = 0..0)
        val after = before.with(0, items(0..8) + ListItem(key = "v9", type = "video", title = "Changed"), 10, keep = 0..0)
        assertSame(before[3], after[3])
        assertEquals("Changed", after[9]?.title)
    }

    /** Dropping an entry past the border of two parts moves the ones between, and keeps all of them. */
    @Test
    fun movesEntriesAcrossParts() {
        val before = LoadedItems.EMPTY.with(0, items(0..99), 200, keep = 0..1).with(1, items(100..199), 200, keep = 0..1)
        val order = (0 until 200).map { "v$it" }
        for ((from, to) in listOf(98 to 101, 101 to 98, 0 to 199, 5 to 5)) {
            val moved = before.moved(from, to)
            assertEquals(order.toMutableList().apply { add(to, removeAt(from)) }, moved.items.map(ListItem::key))
            assertEquals(to, moved.indexOf("v$from"))
        }
        // An entry that is not here can't change places with one that is.
        val partial = LoadedItems.EMPTY.with(0, items(0..99), 200, keep = 0..0)
        assertSame(partial, partial.moved(99, 100))
    }

    @Test
    fun ignoresEntriesBeyondAShorterCount() {
        val loaded = LoadedItems.EMPTY.with(0, items(0..99), 100, keep = 0..0).with(0, items(0..4), 5, keep = 0..0)
        assertEquals(5, loaded.count)
        assertNull(loaded[5])
        // Also when the parts before them are not here.
        val end = LoadedItems.EMPTY.with(1, items(100..199), 150, keep = 1..1)
        assertEquals((100..149).map { "v$it" }, end.items.map(ListItem::key))
    }
}
