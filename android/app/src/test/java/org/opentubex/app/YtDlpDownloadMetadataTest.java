package org.opentubex.app;

import static org.junit.Assert.*;
import org.json.JSONObject;
import org.junit.Test;

public class YtDlpDownloadMetadataTest {
    private static final String FILE = YtDlpDownloads.fileLinePrefix("token");

    @Test public void missingChannelMetadataDoesNotCreateASubscriptionToNA() throws Exception {
        JSONObject item = YtDlpDownloads.parseCompletedFile(
            FILE + "\"video-id\"\t120\t1920\t1080\tnull\tnull\t\"Title\"\t\"/cache/video.mp4\"", FILE);
        assertFalse(item.has("authorId"));
        assertFalse(item.has("author"));
        assertEquals("Title", item.getString("title"));
    }

    @Test public void completedPlaylistEntryRetainsItsOwnChannelAndTitle() throws Exception {
        JSONObject item = YtDlpDownloads.parseCompletedFile(
            FILE + "\"video-id\"\t120\t1920\t1080\t\"Channel \\t name\"\t\"UC-channel\"\t\"Video title\"\t\"/cache/video.mp4\"", FILE);
        assertEquals("Channel \t name", item.optString("author"));
        assertEquals("UC-channel", item.optString("authorId"));
        assertEquals("Video title", item.optString("title"));
        assertEquals("/cache/video.mp4", item.getString("path"));
        assertEquals(120, item.getDouble("duration"), 0);
    }

    @Test public void onlyTheDownloadsOwnFileLinesRecordFiles() throws Exception {
        String fields = "\"video-id\"\tnull\tnull\tnull\tnull\tnull\t\"Title\"\t\"/cache/video.mp4\"";
        assertNull(YtDlpDownloads.parseCompletedFile("__OPENTUBEX_FILE__:" + fields, FILE));
        assertNull(YtDlpDownloads.parseCompletedFile(YtDlpDownloads.fileLinePrefix("other") + fields, FILE));
        JSONObject item = YtDlpDownloads.parseCompletedFile(FILE + fields, FILE);
        assertEquals("/cache/video.mp4", item.getString("path"));
        assertFalse(item.has("duration"));
    }
}
