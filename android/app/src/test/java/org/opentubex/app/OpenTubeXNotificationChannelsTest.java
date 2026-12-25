package org.opentubex.app;

import static org.junit.Assert.assertArrayEquals;

import java.util.Arrays;

import org.junit.Test;

public class OpenTubeXNotificationChannelsTest {
    // Android keeps the user's settings of a channel under its id
    @Test
    public void channelIdsStayStable() {
        assertArrayEquals(
            new String[] { "media-playback", "subscription-refresh", "live-reminders", "yt-dlp-downloads", "new-uploads", "comment-replies" },
            Arrays.stream(OpenTubeXNotificationChannels.specifications()).map(channel -> channel.id).toArray()
        );
    }
}
