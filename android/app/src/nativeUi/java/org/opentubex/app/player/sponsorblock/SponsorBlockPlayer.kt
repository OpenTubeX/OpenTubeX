package org.opentubex.app.player.sponsorblock

import android.os.SystemClock
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.util.Locale
import kotlin.math.ceil
import org.opentubex.app.core.Translations
import org.opentubex.app.player.engine.PlayerController
import org.opentubex.app.player.engine.PlayerState

/** A card about a segment that was skipped or muted, or that can be. */
@Stable
class SegmentNotice(val uuid: String, val kind: Kind) {
    enum class Kind { Prompt, Skipped, Muted, Highlight }

    /** Every segment that one jump skipped. */
    var group: List<String> by mutableStateOf(listOf(uuid))
    var label: String by mutableStateOf("")
    var colors: List<String> by mutableStateOf(emptyList())
    var isMute: Boolean = false
    /** The viewer took the skip or the muting back. */
    var isUndone: Boolean by mutableStateOf(false)
    /** On the clock of [SystemClock.elapsedRealtime], null while it stays. */
    var hidesAtMs: Long? by mutableStateOf(null)
    var remainingMs: Long by mutableStateOf(0L)
    var isPaused: Boolean by mutableStateOf(false)
    /** Where playback was before it went to the highlight. */
    var returnTo: Double? = null
}

/**
 * Skips and mutes the segments of the video that plays, and offers those that
 * the viewer decides about. [update] runs for every change of the position, and
 * a marker of the player stops exactly at the next segment.
 */
@Stable
class SponsorBlockPlayer internal constructor(private val controller: () -> PlayerController, private val onViewerSeek: () -> Unit) {
    val notices = mutableStateListOf<SegmentNotice>()
    var highlight: Segment? by mutableStateOf(null)
        private set
    /** Its label only shows for the first seconds that the video plays. */
    var showsHighlightLabel: Boolean by mutableStateOf(true)
        private set
    /** The notice whose segment the viewer votes on. */
    var editing: String? by mutableStateOf(null)
        private set
    var playback: SegmentPlayback by mutableStateOf(SegmentPlayback())
        private set

    private val kept = HashMap<String, ClosedFloatingPointRange<Double>>()
    private val dismissed = HashSet<String>()
    private val mutedByViewer = HashSet<String>()
    private val unmutedByViewer = HashSet<String>()
    private val announcedMutes = HashSet<String>()
    private var marker: PlayerController.Marker? = null
    private var markerKey: String? = null
    private var highlightLabelMs = HIGHLIGHT_LABEL_MS
    private var lastTickMs = 0L
    private var preview: Preview? = null

    private class Preview(val start: Double, val end: Double, val mute: Boolean)

    private val isActive get() = playback.enabled && playback.segments.isNotEmpty()
    private fun segment(uuid: String) = playback.segments.find { it.uuid == uuid }

    fun setPlayback(next: SegmentPlayback, position: Double) {
        playback = next
        if (!next.enabled) {
            notices.clear()
            announcedMutes.clear()
            editing = null
        }
        notices.removeAll { it.kind == SegmentNotice.Kind.Prompt && !next.prompts }
        update(position, isPlaying = false)
        schedule(position)
    }

    /** Another video plays. */
    fun reset() {
        marker?.remove()
        marker = null
        markerKey = null
        kept.clear()
        dismissed.clear()
        mutedByViewer.clear()
        unmutedByViewer.clear()
        announcedMutes.clear()
        notices.clear()
        highlight = null
        editing = null
        preview = null
        showsHighlightLabel = true
        highlightLabelMs = HIGHLIGHT_LABEL_MS
        controller().setSegmentMuted(false)
        playback = SegmentPlayback()
    }

    /** The end of the video is behind every segment, as the times of some run past it. */
    private fun placeOf(position: Double) = if (controller().state.value.phase == PlayerState.Phase.ENDED) Double.POSITIVE_INFINITY else position

    /** Playback is at [seconds], or the time of a notice went on. */
    fun update(seconds: Double, isPlaying: Boolean) {
        val position = placeOf(seconds)
        val now = SystemClock.elapsedRealtime()
        if (isPlaying && showsHighlightLabel && highlight != null) {
            highlightLabelMs -= (now - lastTickMs).coerceIn(0, 1000)
            if (highlightLabelMs <= 0) showsHighlightLabel = false
        }
        lastTickMs = now
        notices.removeAll { notice -> notice.hidesAtMs?.let { it <= now } == true && notice.uuid != editing }
        followPreview(position)
        if (!isActive || !controller().state.value.isSeekable) {
            if (!isPreviewMuted(position)) controller().setSegmentMuted(false)
            highlight = null
            return
        }
        releaseLeft(position)
        syncPrompts(position)
        highlight = SegmentRules.highlight(playback.segments, position)
        syncMutes(position)
        if (playback.automatic) {
            skip(position)
            schedule(position)
        }
    }

    /** Going back a little must not end in a segment that was just skipped, see clampRewindToSponsorBlockSkips in useSponsorBlockSegments.js. */
    fun limitRewind(target: Double, now: Double): Double {
        if (!isActive || !playback.automatic) return target
        val skipped = playback.segments.filter { !it.isPoint && !it.isMute && it.behavior == Segment.Behavior.AutoSkip && it.uuid !in kept && it.endTime > target && !SegmentRules.isBeforeEnd(now, it.endTime) }
        return maxOf(target, minOf(skipped.maxOfOrNull(Segment::endTime) ?: target, now))
    }

    /** The viewer goes somewhere with a notice or a segment, which leaves no trace in the seek history. */
    private fun goTo(seconds: Double) {
        onViewerSeek()
        controller().seekTo(seconds, byViewer = false)
    }

    private fun skip(position: Double) {
        val end = controller().state.value.durationSeconds ?: return
        val skip = SegmentRules.skipFrom(playback.segments, position, end, kept.keys) ?: return
        controller().seekTo(skip.target, byViewer = false)
        skip.segments.forEach { dismiss(it.uuid) }
        if (playback.notices) showSkipped(skip.segments)
    }

    /** Wakes up at the start of the next segment, which the regular updates would only notice too late. */
    private fun schedule(position: Double) {
        val next = if (isActive && playback.automatic) SegmentRules.nextAutomatic(playback.segments, position, kept.keys) else null
        val key = next?.let { "${it.uuid}:${it.startTime}" }
        if (key == markerKey) return
        marker?.remove()
        markerKey = key
        marker = next?.let { controller().onPosition(it.startTime, repeats = true) { update(maxOf(controller().position, it.startTime), isPlaying = true) } }
    }

    private fun releaseLeft(position: Double) {
        for ((uuid, range) in kept.toMap()) {
            if (position >= range.start - SegmentRules.START_TOLERANCE_SECONDS && SegmentRules.isBeforeEnd(position, range.endInclusive)) continue
            kept -= uuid
            removeNotice(uuid)
        }
    }

    // Prompts

    private fun syncPrompts(position: Double) {
        dismissed.removeAll { uuid -> segment(uuid)?.let { !isAskedAt(it, position) } != false }
        val asked = if (!playback.prompts) emptyList() else playback.segments.filter {
            !it.isPoint && it.behavior == Segment.Behavior.PromptToSkip && it.uuid !in kept && isAskedAt(it, position)
        }
        notices.removeAll { notice -> notice.kind == SegmentNotice.Kind.Prompt && asked.none { it.uuid == notice.uuid } }
        for (segment in asked) {
            if (segment.uuid in dismissed || notices.any { it.uuid == segment.uuid && it.kind == SegmentNotice.Kind.Prompt }) continue
            notices.add(0, SegmentNotice(segment.uuid, SegmentNotice.Kind.Prompt).apply {
                label = segment.label
                colors = listOf(segment.color)
                isMute = segment.isMute
            })
        }
    }

    private fun isAskedAt(segment: Segment, position: Double) = position >= segment.startTime && SegmentRules.isBeforeEnd(position, segment.endTime)

    private fun dismiss(uuid: String) {
        dismissed += uuid
        notices.removeAll { it.kind == SegmentNotice.Kind.Prompt && it.uuid == uuid }
    }

    // Muting

    private fun syncMutes(position: Double) {
        fun isIn(uuid: String) = segment(uuid)?.let { position >= it.startTime && position < it.endTime } == true
        mutedByViewer.removeAll { !isIn(it) }
        unmutedByViewer.removeAll { !isIn(it) }
        val active = playback.segments.filter { segment ->
            segment.isMute && isIn(segment.uuid) && (segment.uuid in mutedByViewer || segment.uuid in unmutedByViewer ||
                (playback.automatic && segment.behavior == Segment.Behavior.AutoSkip))
        }
        for (uuid in announcedMutes.toList()) if (active.none { it.uuid == uuid }) {
            announcedMutes -= uuid
            removeNotice(uuid)
        }
        if (!isPreviewMuted(position)) controller().setSegmentMuted(active.any { it.uuid !in unmutedByViewer })
        if (!playback.notices) return
        for (segment in active) if (announcedMutes.add(segment.uuid)) {
            notices += SegmentNotice(segment.uuid, SegmentNotice.Kind.Muted).apply {
                label = segment.label
                colors = listOf(segment.color)
                isMute = true
                isUndone = segment.uuid in unmutedByViewer
            }
        }
    }

    /** Mutes a segment of the panel, and goes to it when playback is elsewhere. */
    fun muteNow(uuid: String, start: Double, end: Double) {
        mutedByViewer += uuid
        unmutedByViewer -= uuid
        val position = placeOf(controller().position)
        if (position < start || position >= end) goTo(start)
        update(if (position < start || position >= end) start else position, isPlaying = false)
    }

    // Notices

    private fun showSkipped(segments: List<Segment>) {
        val uuids = segments.map(Segment::uuid)
        notices.removeAll { it.kind != SegmentNotice.Kind.Prompt && it.uuid != uuids.first() && it.group.any(uuids::contains) }
        endLostEditing()
        val notice = notices.find { it.uuid == uuids.first() && it.kind == SegmentNotice.Kind.Skipped }
            ?: SegmentNotice(uuids.first(), SegmentNotice.Kind.Skipped).also(notices::add)
        notice.group = uuids
        notice.label = joined(segments.map(Segment::label).distinct())
        notice.colors = segments.map(Segment::color).distinct()
        notice.isUndone = false
        startCountdown(notice)
    }

    private fun startCountdown(notice: SegmentNotice) {
        notice.remainingMs = (playback.noticeSeconds * 1000).toLong()
        notice.isPaused = false
        notice.hidesAtMs = SystemClock.elapsedRealtime() + notice.remainingMs
    }

    private fun removeNotice(uuid: String) {
        notices.removeAll { it.kind != SegmentNotice.Kind.Prompt && (it.uuid == uuid || uuid in it.group) }
        endLostEditing()
    }

    /** A later notice about the same segment starts without its votes. */
    private fun endLostEditing() {
        if (notices.none { it.uuid == editing && it.kind != SegmentNotice.Kind.Prompt }) editing = null
    }

    fun close(notice: SegmentNotice) {
        if (notice.kind == SegmentNotice.Kind.Prompt) dismiss(notice.uuid)
        else {
            notices.remove(notice)
            endLostEditing()
        }
    }

    /** Opens or closes the votes about a skipped segment, whose card then stays. */
    fun toggleEditing(notice: SegmentNotice) {
        val opens = editing != notice.uuid
        // Only one shows its votes, so the time of the one before goes on.
        notices.find { it.uuid == editing && it.isPaused }?.let {
            it.hidesAtMs = SystemClock.elapsedRealtime() + it.remainingMs
            it.isPaused = false
        }
        editing = if (opens) notice.uuid else null
        val hidesAt = notice.hidesAtMs
        if (opens && hidesAt != null) {
            notice.remainingMs = maxOf(0, hidesAt - SystemClock.elapsedRealtime())
            notice.hidesAtMs = null
            notice.isPaused = true
        }
    }

    /** The button of a notice. */
    fun act(notice: SegmentNotice) {
        when (notice.kind) {
            SegmentNotice.Kind.Prompt -> acceptPrompt(notice)
            SegmentNotice.Kind.Highlight -> {
                notice.returnTo?.let(::goTo)
                close(notice)
            }
            SegmentNotice.Kind.Muted -> {
                if (notice.isUndone) {
                    unmutedByViewer -= notice.uuid
                    mutedByViewer += notice.uuid
                } else {
                    unmutedByViewer += notice.uuid
                    mutedByViewer -= notice.uuid
                }
                notice.isUndone = !notice.isUndone
                syncMutes(controller().position)
            }
            SegmentNotice.Kind.Skipped -> if (notice.isUndone) skipAgain(notice) else undoSkip(notice)
        }
    }

    private fun acceptPrompt(notice: SegmentNotice) {
        val segment = segment(notice.uuid) ?: return
        dismiss(segment.uuid)
        if (segment.isMute) {
            mutedByViewer += segment.uuid
            syncMutes(controller().position)
            return
        }
        goTo(minOf(segment.endTime, controller().state.value.durationSeconds ?: segment.endTime))
        if (playback.notices) showSkipped(listOf(segment))
    }

    private fun undoSkip(notice: SegmentNotice) {
        val segments = notice.group.mapNotNull(::segment).ifEmpty { return }
        val range = segments.minOf(Segment::startTime)..segments.maxOf(Segment::endTime)
        for (segment in segments) {
            kept[segment.uuid] = range
            dismiss(segment.uuid)
        }
        goTo(range.start)
        notice.isUndone = true
        notice.hidesAtMs = null
        notice.isPaused = false
        schedule(range.start)
    }

    private fun skipAgain(notice: SegmentNotice) {
        val segments = notice.group.mapNotNull(::segment).ifEmpty { return }
        for (segment in segments) {
            kept -= segment.uuid
            dismiss(segment.uuid)
        }
        goTo(minOf(segments.maxOf(Segment::endTime), controller().state.value.durationSeconds ?: Double.MAX_VALUE))
        notice.isUndone = false
        startCountdown(notice)
    }

    fun skipToHighlight() {
        val segment = highlight ?: return
        val from = controller().position
        goTo(segment.startTime)
        highlight = null
        if (!playback.notices) return
        notices += SegmentNotice(segment.uuid, SegmentNotice.Kind.Highlight).apply {
            label = segment.label
            colors = listOf(segment.color)
            returnTo = from
            startCountdown(this)
        }
    }

    /** What Enter does on a keyboard. False when nothing is offered. */
    fun actOnLatest(): Boolean {
        val notice = notices.lastOrNull { it.kind == SegmentNotice.Kind.Prompt } ?: notices.lastOrNull()
        if (notice != null) act(notice)
        else if (highlight != null) skipToHighlight()
        else return false
        return true
    }

    /** What the chip of a notice counts down, in whole seconds. */
    fun remainingSeconds(notice: SegmentNotice, position: Double, nowMs: Long): Int {
        val hidesAt = notice.hidesAtMs
        val seconds = when {
            hidesAt != null -> (hidesAt - nowMs) / 1000.0
            else -> (notice.group.mapNotNull(::segment).maxOfOrNull { if (it.isPoint) it.startTime else it.endTime } ?: position) - position
        }
        return ceil(maxOf(0.0, seconds)).toInt()
    }

    // Drafts

    /** Plays a draft as others will see it, which skips or mutes it once. */
    fun preview(start: Double, end: Double, mute: Boolean) {
        preview = Preview(start, end, mute)
    }

    /** Before the draft, the published segments decide about the sound. Inside of it, [followPreview] only keeps a preview that mutes. */
    private fun isPreviewMuted(position: Double) = preview?.let { position >= it.start } == true

    private fun followPreview(position: Double) {
        val current = preview ?: return
        if (position < current.start) {
            if (position < current.start - PREVIEW_RANGE_SECONDS) preview = null
            return
        }
        if (position >= current.end) preview = null
        else if (current.mute) controller().setSegmentMuted(true)
        else {
            preview = null
            controller().seekTo(current.end, byViewer = false)
        }
    }

    private companion object {
        const val HIGHLIGHT_LABEL_MS = 5_000L
        /** A preview starts two seconds before its segment. */
        const val PREVIEW_RANGE_SECONDS = 5.0

        /** The names as a list in the language of the app. */
        fun joined(names: List<String>): String {
            if (names.size < 2) return names.firstOrNull().orEmpty()
            val locale = Locale.forLanguageTag(Translations.catalog.locale)
            return android.icu.text.ListFormatter.getInstance(locale).format(names)
        }
    }
}
