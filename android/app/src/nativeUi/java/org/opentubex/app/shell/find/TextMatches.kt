package org.opentubex.app.shell.find

import java.text.Normalizer

/** Letters that have no accent to drop, but are typed without their stroke or as two letters. As in src/renderer/helpers/textSearch.js. */
private val FOLDS = mapOf('ß' to "ss", 'æ' to "ae", 'œ' to "oe", 'ø' to "o", 'ł' to "l", 'đ' to "d", 'ð' to "d", 'þ' to "th", 'ħ' to "h", 'ŧ' to "t")

/** Text without case and accents, and where each of its letters came from. */
private class Folded(text: String) {
    val origins = ArrayList<Int>(text.length)
    val letters = StringBuilder(text.length).apply {
        text.forEachIndexed { index, character ->
            val folded = when {
                character.code < 128 -> character.lowercaseChar().toString()
                else -> FOLDS[character.lowercaseChar()] ?: Normalizer.normalize(character.lowercase(), Normalizer.Form.NFKD).filterNot { Character.getType(it) in MARKS }
            }
            append(folded)
            repeat(folded.length) { origins += index }
        }
    }.toString()
}

private val MARKS = setOf(Character.NON_SPACING_MARK.toInt(), Character.COMBINING_SPACING_MARK.toInt(), Character.ENCLOSING_MARK.toInt())

/** Where [query] is in the text, whatever its case and accents. Matches do not overlap. */
internal fun findMatches(text: String, query: String): List<IntRange> {
    val wanted = Folded(query.trim()).letters
    if (wanted.isEmpty() || text.isEmpty()) return emptyList()
    val folded = Folded(text)
    val matches = ArrayList<IntRange>()
    var from = 0
    while (true) {
        val start = folded.letters.indexOf(wanted, from)
        if (start == -1) return matches
        val end = folded.origins[start + wanted.length - 1]
        matches += folded.origins[start]..end
        from = start + wanted.length
        // Another letter of the same ß would be found at the same place again.
        while (folded.origins.getOrNull(from) == end) from++
    }
}
