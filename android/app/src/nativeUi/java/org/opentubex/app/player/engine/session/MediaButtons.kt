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
    val DEFAULT = listOf("previoustrack", "nexttrack", "seekbackward", "seekforward", "mark")

    /** The actions behind each button. The player offers the loop action that matches whether the video loops. */
    private val ACTIONS = mapOf(
        "previoustrack" to listOf(MediaAction.PREVIOUS),
        "nexttrack" to listOf(MediaAction.NEXT),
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

    class Layout<T>(val left: T?, val right: T?, val extras: List<T>)

    /**
     * Where the buttons that the video offers go: on either side of the progress bar, and after it. Next never takes
     * the left side, and previous never the right one.
     */
    fun <T> layout(buttons: List<T>, id: (T) -> String): Layout<T> {
        val first = buttons.getOrNull(0)
        val second = buttons.getOrNull(1)
        val extras = buttons.drop(2)
        val isSwapped = first?.let(id) == MediaAction.NEXT.id || second?.let(id) == MediaAction.PREVIOUS.id
        return if (isSwapped) Layout(second, first, extras) else Layout(first, second, extras)
    }

    /**
     * The previous and next that Android shows as its own buttons. In other places they are buttons like the others.
     */
    fun skips(buttons: List<String>, available: Set<MediaAction>): Set<MediaAction> {
        val layout = layout(actions(buttons, available), MediaAction::id)
        return setOfNotNull(layout.left.takeIf { it == MediaAction.PREVIOUS }, layout.right.takeIf { it == MediaAction.NEXT })
    }

    /**
     * What the previous and next keys of headphones do, or null to leave a key to Android, which ignores those whose
     * button is not its own.
     */
    fun headphoneKeys(available: Set<MediaAction>, buttons: List<String>, prefersSeek: Boolean): Pair<MediaAction?, MediaAction?> {
        // A video that can't seek keeps previous and next.
        if (prefersSeek && MediaAction.REWIND in available && MediaAction.FAST_FORWARD in available) return MediaAction.REWIND to MediaAction.FAST_FORWARD
        val others = available - skips(buttons, available)
        return MediaAction.PREVIOUS.takeIf(others::contains) to MediaAction.NEXT.takeIf(others::contains)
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
