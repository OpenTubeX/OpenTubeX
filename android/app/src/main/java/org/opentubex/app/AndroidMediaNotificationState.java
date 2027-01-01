package org.opentubex.app;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;

final class AndroidMediaNotificationState {
    // The expanded media notification shows at most five buttons.
    private static final int MAX_NOTIFICATION_ACTIONS = 5;

    private AndroidMediaNotificationState() {}

    static String metadataSignature(
        String title,
        String artist,
        long durationMs,
        String artworkUrl,
        boolean hasArtwork
    ) {
        return String.join("\u0000",
            title,
            artist,
            String.valueOf(durationMs),
            hasArtwork ? artworkUrl : ""
        );
    }

    static String notificationSignature(
        String metadataSignature,
        String playbackState,
        Set<String> actions,
        List<String> buttons
    ) {
        return String.join("\u0000",
            metadataSignature,
            playbackState,
            new TreeSet<>(actions).toString(),
            buttons.toString()
        );
    }

    /**
     * The buttons of the notification before Android 13, laid out like the
     * system media controls of later versions. Stop stays last.
     *
     * @param buttons the user's buttons: those left and right of play or pause,
     *     which are empty without one, and the ones after them
     */
    static List<String> notificationActions(
        Set<String> actions,
        List<String> buttons,
        String playbackState
    ) {
        List<String> result = new ArrayList<>();
        if (!buttons.get(0).isEmpty()) result.add(buttons.get(0));

        String toggle = "playing".equals(playbackState) ? AndroidMediaActions.PAUSE : AndroidMediaActions.PLAY;
        if (actions.contains(toggle)) result.add(toggle);

        if (!buttons.get(1).isEmpty()) result.add(buttons.get(1));

        boolean stop = actions.contains(AndroidMediaActions.STOP);
        int limit = MAX_NOTIFICATION_ACTIONS - (stop ? 1 : 0);
        for (int index = 2; index < buttons.size() && result.size() < limit; index++) result.add(buttons.get(index));
        if (stop) result.add(AndroidMediaActions.STOP);
        return result;
    }
}
