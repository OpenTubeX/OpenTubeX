package org.opentubex.app;

import java.util.Set;

final class AndroidMediaActions {
    static final String PLAY = "play";
    static final String PAUSE = "pause";
    static final String STOP = "stop";
    static final String SEEK_BACKWARD = "seekbackward";
    static final String SEEK_FORWARD = "seekforward";
    static final String SEEK_TO = "seekto";
    static final String PREVIOUS = "previoustrack";
    static final String NEXT = "nexttrack";
    static final String PREVIOUS_CHAPTER = "previouschapter";
    static final String NEXT_CHAPTER = "nextchapter";
    // The renderer offers the one that matches the current loop state.
    static final String ENABLE_LOOP = "enableloop";
    static final String DISABLE_LOOP = "disableloop";
    // Saves the current moment as a timestamp marker without pausing
    static final String MARK = "mark";

    // The buttons that users can add to the notification, besides previous,
    // play or pause, and next.
    private static final Set<String> CUSTOM = Set.of(
        SEEK_BACKWARD, SEEK_FORWARD, PREVIOUS_CHAPTER, NEXT_CHAPTER, ENABLE_LOOP, DISABLE_LOOP, MARK
    );

    private AndroidMediaActions() {}

    static boolean isCustom(String action) {
        return CUSTOM.contains(action);
    }

    static boolean startsPlayback(String action) {
        return PLAY.equals(action) || PREVIOUS.equals(action) || NEXT.equals(action);
    }
}
