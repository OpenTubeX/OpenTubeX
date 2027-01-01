package org.opentubex.app.player.engine.control

import kotlin.math.abs
import kotlin.math.min

/**
 * The places a viewer jumped away from in a video, so that a misclicked seek
 * never loses their position. Like an editor's jump list, stepping back and
 * forward walks the entries, and a new jump keeps the newer entries instead of
 * discarding them. See src/renderer/helpers/player/seekHistory.js.
 */
data class SeekHistory(
    /** Oldest first. */
    val entries: List<Entry> = emptyList(),
    /** The entry being revisited, or the number of entries while none is. */
    val index: Int = 0,
) {
    /**
     * A [position] in seconds, and when the viewer last left it, in Unix milliseconds. [hasStayed] is false for
     * places that they only passed while searching.
     */
    data class Entry(val position: Double, val leftAt: Long, val hasStayed: Boolean)

    class Step(val history: SeekHistory, val target: Double)

    /** The entry being revisited, null while none is. */
    val revisited: Entry? get() = entries.getOrNull(index)

    /**
     * The entries worth offering in a list, newest first. Stepping back and forward walks the others too. The newest
     * one is always listed, as it may be the place that a misclick just left.
     */
    val listed: List<Entry>
        get() = entries.filterIndexed { position, entry -> entry.hasStayed || position == index || position == entries.lastIndex }.reversed()

    /** Records leaving [from] with a new jump. A revisited entry moves to the end, as it is the place being left. */
    fun jump(from: Double, hasStayed: Boolean, now: Long): SeekHistory {
        val others = entries.filterIndexed { position, _ -> position != index }
        return append(others, leave(Entry(from, now, hasStayed))).let { SeekHistory(it, it.size) }
    }

    /** Goes to the place before, and remembers [current] so that stepping forward returns to it. */
    fun back(current: Double, hasStayed: Boolean, now: Long): Step? {
        val left = Entry(current, now, hasStayed)
        val updated = if (index < entries.size) leaveRevisited(left) else append(entries, left)
        val position = min(index, updated.size - 1)
        if (position <= 0) return null
        return Step(SeekHistory(updated, position - 1), updated[position - 1].position)
    }

    fun forward(current: Double, hasStayed: Boolean, now: Long): Step? {
        if (index >= entries.size - 1) return null
        val updated = leaveRevisited(Entry(current, now, hasStayed))
        return Step(SeekHistory(updated, index + 1), updated[index + 1].position)
    }

    /** The viewer can have gone on from the revisited entry, whose stay then does not count for the place they leave. */
    private fun leave(left: Entry): Entry {
        val revisited = revisited ?: return left
        return left.copy(hasStayed = left.hasStayed || revisited.hasStayed && abs(left.position - revisited.position) < MIN_JUMP_SECONDS)
    }

    private fun leaveRevisited(left: Entry) = entries.mapIndexed { position, entry -> if (position == index) leave(left) else entry }

    companion object {
        /** Shorter jumps adjust the position instead of leaving a place. */
        const val MIN_JUMP_SECONDS = 15.0
        /** Positions closer than this are the same place. */
        private const val SAME_PLACE_SECONDS = 5.0
        const val MAX_ENTRIES = 50

        private fun append(entries: List<Entry>, entry: Entry): List<Entry> {
            val (same, others) = entries.partition { abs(it.position - entry.position) < SAME_PLACE_SECONDS }
            return (others + entry.copy(hasStayed = entry.hasStayed || same.any(Entry::hasStayed))).takeLast(MAX_ENTRIES)
        }
    }
}

/** Remembers where the viewer jumped from in each video of this session, so that accidental seeks can be undone. */
internal class SeekHistories {
    private val histories = LinkedHashMap<String, SeekHistory>()
    /** Seeks in quick succession, and all of a drag, leave the starting position only once. */
    private var jump: Jump? = null
    /** When the last jump landed, null while the viewer is where the video opened. */
    private var arrivedAtMs: Long? = null

    private class Jump(val videoId: String, val from: Double, var lastAtMs: Long, var isRecorded: Boolean = false, var landed: Double = from)

    operator fun get(videoId: String): SeekHistory = histories[videoId] ?: SeekHistory()

    private operator fun set(videoId: String, history: SeekHistory) {
        // The least recently changed video is forgotten first.
        histories.remove(videoId)
        histories[videoId] = history
        if (histories.size > MAX_VIDEOS) histories.remove(histories.keys.first())
    }

    /** A video opens, and the viewer is where it starts. */
    fun open() {
        jump = null
        arrivedAtMs = null
    }

    /** The next seek is a jump of its own, however soon it follows the last one. */
    fun startJump() {
        jump = null
    }

    /** Notes a seek of the viewer. [nowMs] is a clock that never goes back, [time] the one of the calendar. */
    fun note(videoId: String, from: Double, to: Double, isScrubbing: Boolean, nowMs: Long, time: Long) {
        val going = jump?.takeIf { isScrubbing || nowMs - it.lastAtMs <= JUMP_WINDOW_MS } ?: Jump(videoId, from, nowMs).also { jump = it }
        going.lastAtMs = nowMs
        if (!going.isRecorded && abs(to - going.from) >= SeekHistory.MIN_JUMP_SECONDS) {
            going.isRecorded = true
            this[videoId] = this[videoId].jump(going.from, hasStayed(nowMs), time)
        }
        // Shorter seeks only adjust the position, so the viewer is still at the same place.
        if (abs(to - going.landed) >= SeekHistory.MIN_JUMP_SECONDS) {
            going.landed = to
            arrivedAtMs = nowMs
        }
    }

    /** Where to go to undo a jump, or with [forward] to do it again. */
    fun step(videoId: String, position: Double, forward: Boolean, nowMs: Long, time: Long): Double? {
        val history = this[videoId]
        val step = (if (forward) history.forward(position, hasStayed(nowMs), time) else history.back(position, hasStayed(nowMs), time)) ?: return null
        jump = null
        this[videoId] = step.history
        if (abs(step.target - position) >= SeekHistory.MIN_JUMP_SECONDS) arrivedAtMs = nowMs
        return step.target
    }

    private fun hasStayed(nowMs: Long) = arrivedAtMs.let { it == null || nowMs - it >= MIN_STAY_MS }

    fun forget(videoIds: Collection<String>) {
        histories.keys.removeAll(videoIds.toSet())
        if (jump?.videoId in videoIds) jump = null
    }

    fun clear() {
        histories.clear()
        jump = null
    }

    private companion object {
        const val MAX_VIDEOS = 50
        const val JUMP_WINDOW_MS = 1000L
        /** Places left sooner than this were only passed while searching. */
        const val MIN_STAY_MS = 5000L
    }
}
