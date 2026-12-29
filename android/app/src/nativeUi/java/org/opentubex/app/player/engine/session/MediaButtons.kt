package org.opentubex.app.player.engine.session

/** Something the media notification, the lock screen, a headset or the Picture-in-Picture window can ask for. */
enum class MediaAction(val id: String) {
    REWIND("seekbackward"),
    FAST_FORWARD("seekforward"),
    PREVIOUS_CHAPTER("previouschapter"),
    NEXT_CHAPTER("nextchapter"),
    ENABLE_LOOP("enableloop"),
    DISABLE_LOOP("disableloop"),
    /** Saves the current moment as a timestamp marker without pausing. */
    MARK("mark"),
    PREVIOUS("previoustrack"),
    NEXT("nexttrack"),
}

/** The buttons next to play and pause, see src/renderer/helpers/mediaNotificationButtons.js. */
internal object MediaButtons {
    val DEFAULT = listOf("seekbackward", "seekforward", "mark")

    /** The actions behind each button. The player offers the loop action that matches whether the video loops. */
    private val ACTIONS = mapOf(
        "seekbackward" to listOf(MediaAction.REWIND),
        "seekforward" to listOf(MediaAction.FAST_FORWARD),
        "previouschapter" to listOf(MediaAction.PREVIOUS_CHAPTER),
        "nextchapter" to listOf(MediaAction.NEXT_CHAPTER),
        "loop" to listOf(MediaAction.ENABLE_LOOP, MediaAction.DISABLE_LOOP),
        "mark" to listOf(MediaAction.MARK),
    )

    /** The actions of the user's buttons that the video offers, in the user's order. */
    fun actions(buttons: List<String>, available: Set<MediaAction>): List<MediaAction> =
        buttons.distinct().mapNotNull { button -> ACTIONS[button]?.firstOrNull(available::contains) }

    class Layout(val previous: MediaAction?, val next: MediaAction?, val extras: List<MediaAction>)

    /**
     * Where the buttons go: the places of previous and next, which the first of
     * the user's buttons take when the video has neither, and the rest after them.
     */
    fun layout(actions: List<MediaAction>, available: Set<MediaAction>): Layout {
        val rest = ArrayDeque(actions)
        val previous = if (MediaAction.PREVIOUS in available) MediaAction.PREVIOUS else rest.removeFirstOrNull()
        val next = if (MediaAction.NEXT in available) MediaAction.NEXT else rest.removeFirstOrNull()
        return Layout(previous, next, rest.toList())
    }

    /**
     * The actions of the Picture-in-Picture window, around play and pause. Android may show only three, so previous
     * and next share their places with rewind and fast forward. The video may lack the preferred ones, such as a live
     * stream that can't rewind.
     */
    fun pictureInPicture(available: Set<MediaAction>, prefersSeek: Boolean): Pair<MediaAction?, MediaAction?> {
        fun choose(skip: MediaAction, seek: MediaAction) = (if (prefersSeek) listOf(seek, skip) else listOf(skip, seek)).firstOrNull(available::contains)
        return choose(MediaAction.PREVIOUS, MediaAction.REWIND) to choose(MediaAction.NEXT, MediaAction.FAST_FORWARD)
    }
}
