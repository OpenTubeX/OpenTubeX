package org.opentubex.app;

import java.util.ArrayList;
import java.util.Iterator;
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
        List<String> customActions
    ) {
        return String.join("\u0000",
            metadataSignature,
            playbackState,
            new TreeSet<>(actions).toString(),
            customActions.toString()
        );
    }

    /**
     * The buttons of the notification before Android 13, laid out like the
     * system media controls of later versions lay out the playback state: the
     * user's buttons take the places of previous and next when the video has
     * none, and the rest follow in their order. Stop stays last.
     */
    static List<String> notificationActions(
        Set<String> actions,
        List<String> customActions,
        String playbackState
    ) {
        Iterator<String> custom = customActions.iterator();
        List<String> result = new ArrayList<>();
        if (actions.contains(AndroidMediaActions.PREVIOUS)) result.add(AndroidMediaActions.PREVIOUS);
        else if (custom.hasNext()) result.add(custom.next());

        String toggle = "playing".equals(playbackState) ? AndroidMediaActions.PAUSE : AndroidMediaActions.PLAY;
        if (actions.contains(toggle)) result.add(toggle);

        if (actions.contains(AndroidMediaActions.NEXT)) result.add(AndroidMediaActions.NEXT);
        else if (custom.hasNext()) result.add(custom.next());

        boolean stop = actions.contains(AndroidMediaActions.STOP);
        int limit = MAX_NOTIFICATION_ACTIONS - (stop ? 1 : 0);
        while (custom.hasNext() && result.size() < limit) result.add(custom.next());
        if (stop) result.add(AndroidMediaActions.STOP);
        return result;
    }
}
