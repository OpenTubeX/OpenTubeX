package org.opentubex.app.player.engine.control

import kotlinx.serialization.Serializable

@Serializable
data class Chapter(val title: String, val startSeconds: Double, val endSeconds: Double = Double.MAX_VALUE)

enum class ChapterStep {
    NEXT,
    PREVIOUS,
    /** Returns to the start of the current chapter, or to the previous one near its start. */
    RESTART,
}

/** The index of the chapter to seek to, null when there is none. See chapterNavigation.js. */
internal fun chapterTarget(chapters: List<Chapter>, position: Double, step: ChapterStep): Int? {
    // A seek to the start of a chapter can land a rounding error before it.
    val index = chapters.indexOfLast { it.startSeconds <= position + 0.001 }
    return when {
        step == ChapterStep.NEXT -> (index + 1).takeIf { it < chapters.size }
        index < 0 -> null
        step == ChapterStep.PREVIOUS -> (index - 1).takeIf { index > 0 }
        index > 0 && position - chapters[index].startSeconds < 3 -> index - 1
        else -> index
    }
}
