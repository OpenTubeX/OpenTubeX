package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import org.junit.Test;

public class AndroidMediaNotificationStateTest {
    @Test
    public void positionOnlyUpdatesDoNotChangeNotificationSignature() {
        Set<String> actions = new HashSet<>();
        actions.add(AndroidMediaActions.PAUSE);
        actions.add(AndroidMediaActions.STOP);

        String metadata = AndroidMediaNotificationState.metadataSignature(
            "Video", "Channel", 120_000, "https://example.com/art.jpg", true
        );
        String first = AndroidMediaNotificationState.notificationSignature(metadata, "playing", actions, Collections.emptyList());
        String second = AndroidMediaNotificationState.notificationSignature(metadata, "playing", actions, Collections.emptyList());

        assertEquals(first, second);
    }

    @Test
    public void visibleNotificationChangesInvalidateItsSignature() {
        Set<String> actions = new HashSet<>();
        actions.add(AndroidMediaActions.PAUSE);

        String withoutArtwork = AndroidMediaNotificationState.metadataSignature(
            "Video", "Channel", 120_000, "https://example.com/art.jpg", false
        );
        String withArtwork = AndroidMediaNotificationState.metadataSignature(
            "Video", "Channel", 120_000, "https://example.com/art.jpg", true
        );

        assertNotEquals(withoutArtwork, withArtwork);
        assertNotEquals(
            AndroidMediaNotificationState.notificationSignature(withArtwork, "playing", actions, Collections.emptyList()),
            AndroidMediaNotificationState.notificationSignature(withArtwork, "paused", actions, Collections.emptyList())
        );
        // Reordering the user's buttons moves them in the notification.
        assertNotEquals(
            AndroidMediaNotificationState.notificationSignature(withArtwork, "playing", actions,
                Arrays.asList(AndroidMediaActions.SEEK_BACKWARD, AndroidMediaActions.MARK)),
            AndroidMediaNotificationState.notificationSignature(withArtwork, "playing", actions,
                Arrays.asList(AndroidMediaActions.MARK, AndroidMediaActions.SEEK_BACKWARD))
        );
    }

    @Test
    public void customButtonsTakeTheMissingPlacesOfPreviousAndNext() {
        List<String> custom = Arrays.asList(
            AndroidMediaActions.SEEK_BACKWARD,
            AndroidMediaActions.SEEK_FORWARD,
            AndroidMediaActions.MARK
        );
        Set<String> single = new HashSet<>(custom);
        single.addAll(Arrays.asList(AndroidMediaActions.PAUSE, AndroidMediaActions.STOP));
        assertEquals(
            Arrays.asList(
                AndroidMediaActions.SEEK_BACKWARD,
                AndroidMediaActions.PAUSE,
                AndroidMediaActions.SEEK_FORWARD,
                AndroidMediaActions.MARK,
                AndroidMediaActions.STOP
            ),
            AndroidMediaNotificationState.notificationActions(single, custom, "playing")
        );

        // With previous and next, only one of them still fits before Stop.
        Set<String> playlist = new HashSet<>(single);
        playlist.addAll(Arrays.asList(AndroidMediaActions.PREVIOUS, AndroidMediaActions.NEXT));
        assertEquals(
            Arrays.asList(
                AndroidMediaActions.PREVIOUS,
                AndroidMediaActions.PAUSE,
                AndroidMediaActions.NEXT,
                AndroidMediaActions.SEEK_BACKWARD,
                AndroidMediaActions.STOP
            ),
            AndroidMediaNotificationState.notificationActions(playlist, custom, "playing")
        );
    }
}
