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
    public void buttonsSurroundPlayAndStopStaysLast() {
        Set<String> actions = new HashSet<>(Arrays.asList(
            AndroidMediaActions.PAUSE, AndroidMediaActions.STOP, AndroidMediaActions.NEXT
        ));
        assertEquals(
            Arrays.asList(
                AndroidMediaActions.SEEK_BACKWARD,
                AndroidMediaActions.PAUSE,
                AndroidMediaActions.SEEK_FORWARD,
                AndroidMediaActions.PREVIOUS_CHAPTER,
                AndroidMediaActions.STOP
            ),
            AndroidMediaNotificationState.notificationActions(actions, Arrays.asList(
                AndroidMediaActions.SEEK_BACKWARD,
                AndroidMediaActions.SEEK_FORWARD,
                AndroidMediaActions.PREVIOUS_CHAPTER,
                AndroidMediaActions.NEXT_CHAPTER
            ), "playing")
        );
        assertEquals(
            Arrays.asList(AndroidMediaActions.PAUSE, AndroidMediaActions.NEXT, AndroidMediaActions.STOP),
            AndroidMediaNotificationState.notificationActions(actions, Arrays.asList("", AndroidMediaActions.NEXT), "playing")
        );
    }
}
