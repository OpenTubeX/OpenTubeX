package org.opentubex.app;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import java.util.Arrays;
import java.util.List;
import static org.junit.Assert.*;

public class YtDlpDownloadProgressTest {
    private static final String LIVE = YtDlpDownloads.liveLinePrefix("token");

    @Test public void preparationAndProcessingClearStaleTransferMetrics() throws Exception {
        JSONObject record = new JSONObject().put("status", "downloading").put("percent", 97.3)
            .put("speed", "2MiB/s").put("eta", "00:00");
        YtDlpDownloads.updateProgress(record, "__OPENTUBEX_PREPARING__:aaaaaaaaaaa\t3\t12\t\"Caf\\u00e9\\tvideo\"");
        assertEquals("aaaaaaaaaaa", record.getString("currentVideoId"));
        assertEquals("Caf\u00e9\tvideo", record.getString("currentTitle"));
        assertEquals(3, record.getInt("playlistIndex"));
        assertEquals(12, record.getInt("playlistCount"));
        assertEquals("preparing", record.getString("status"));
        assertEquals(0, record.getDouble("percent"), 0);
        assertTrue(record.isNull("eta"));
        assertTrue(record.isNull("speed"));
        YtDlpDownloads.updateProgress(record, "__OPENTUBEX_DOWNLOAD__:downloading\t97.3%\t2MiB/s\t00:00");
        assertEquals("downloading", record.getString("status"));
        assertEquals(97.3, record.getDouble("percent"), 0);
        YtDlpDownloads.updateProgress(record, "__OPENTUBEX_DOWNLOAD__:finished\t97.3%\t2MiB/s\t00:00");
        assertEquals("processing", record.getString("status"));
        assertTrue(record.isNull("eta"));
        assertTrue(record.isNull("speed"));
        YtDlpDownloads.updateProgress(record, "__OPENTUBEX_PROCESSING__:Merger\tstarted");
        assertEquals("processing", record.getString("status"));
        YtDlpDownloads.updateProgress(record, "__OPENTUBEX_DOWNLOAD__:downloading\t0.1%\t Unknown B/s\tUnknown");
        assertEquals("downloading", record.getString("status"));
        assertTrue(record.isNull("speed"));
        assertTrue(record.isNull("eta"));
    }

    @Test public void savingAChatShowsHowFarItIs() throws Exception {
        JSONObject record = new JSONObject().put("status", "preparing");
        YtDlpDownloads.updateProgress(record, "__OPENTUBEX_PROCESSING__:OpenTubeXTwitchChat\tprocessing\t42.5");
        assertEquals("processing", record.getString("status"));
        assertEquals("OpenTubeXTwitchChat", record.getString("step"));
        assertEquals(42.5, record.getDouble("percent"), 0);
        YtDlpDownloads.updateProgress(record, "__OPENTUBEX_PROCESSING__:Merger\tstarted\t");
        assertEquals(0, record.getDouble("percent"), 0);
    }

    @Test public void liveRecordingsShowTheLengthAndSizeThatFfmpegReports() throws Exception {
        JSONObject part = new JSONObject().put("status", "preparing").put("percent", 0);
        // A media address can print a live line, but not one with the download's token
        YtDlpDownloads.updateProgress(part, "__OPENTUBEX_LIVE__:True", null, LIVE);
        YtDlpDownloads.updateProgress(part, YtDlpDownloads.liveLinePrefix("other") + "True", null, LIVE);
        assertFalse(part.has("live"));
        YtDlpDownloads.updateProgress(part, LIVE + "True", null, LIVE);
        for (String line : Arrays.asList("total_size=N/A", "out_time_us=N/A", "progress=continue", "total_size=10485760",
            "out_time_us=9648333", "out_time=00:00:09.648333", "speed=1.01x", "progress=continue")) {
            YtDlpDownloads.updateProgress(part, line);
        }
        assertEquals("downloading", part.getString("status"));
        assertEquals(9.648333, part.getDouble("recordedSeconds"), 0);
        assertEquals(10485760, part.getLong("recordedBytes"));
        JSONObject record = new JSONObject();
        YtDlpDownloads.showProgress(record, Arrays.asList(part), null);
        assertTrue(record.getBoolean("live"));
        assertEquals(10485760, record.getLong("recordedBytes"));

        // FFmpeg reports once more while it finishes a stopped recording
        part.put("stopping", System.currentTimeMillis()).put("status", "processing");
        YtDlpDownloads.updateProgress(part, "progress=continue");
        assertEquals("processing", part.getString("status"));
        // A recording that keeps going after the stop request can be stopped again
        part.put("stopping", System.currentTimeMillis() - YtDlpDownloads.STOP_UNANSWERED_MS);
        YtDlpDownloads.updateProgress(part, "progress=continue");
        assertEquals("downloading", part.getString("status"));
        assertFalse(part.has("stopping"));
        part.put("stopping", System.currentTimeMillis()).put("status", "processing");

        // A live video earlier in a playlist must not mark the next one as live,
        // and non-live FFmpeg downloads (such as clipped sections) report percentage and ETA
        YtDlpDownloads.updateProgress(part, "__OPENTUBEX_PREPARING__:bbbbbbbbbbb\t2\t2\t\"Video\"");
        assertFalse(part.getBoolean("live"));
        assertFalse(part.has("recordedSeconds"));
        assertFalse(part.has("stopping"));
        JSONObject clipPayload = new JSONObject().put("mode", "video").put("startTime", "00:01:00").put("endTime", "00:03:00");
        YtDlpDownloads.updateProgress(part, LIVE + "False\t600", clipPayload, LIVE);
        YtDlpDownloads.updateProgress(part, "out_time_us=30000000", clipPayload, LIVE);
        YtDlpDownloads.updateProgress(part, "speed= 0.5x", clipPayload, LIVE);
        YtDlpDownloads.updateProgress(part, "progress=continue", clipPayload, LIVE);
        assertEquals("downloading", part.getString("status"));
        assertFalse(part.getBoolean("live"));
        assertFalse(part.has("recordedSeconds"));
        assertEquals(25.0, part.getDouble("percent"), 0.001);
        assertEquals("0.5x", part.getString("speed"));
        assertEquals("03:00", part.getString("eta"));
        YtDlpDownloads.updateProgress(part, "progress=end", clipPayload, LIVE);
        assertEquals("processing", part.getString("status"));
        assertTrue(part.isNull("speed"));
        assertTrue(part.isNull("eta"));

        // Open-ended clip with unknown duration and scientific-notation speed must not throw or stay preparing
        JSONObject openEnded = new JSONObject().put("status", "preparing").put("percent", 0);
        JSONObject openEndedPayload = new JSONObject().put("mode", "video").put("startTime", "00:01:00");
        YtDlpDownloads.updateProgress(openEnded, LIVE + "False", openEndedPayload, LIVE);
        YtDlpDownloads.updateProgress(openEnded, "out_time_us=30000000", openEndedPayload, LIVE);
        YtDlpDownloads.updateProgress(openEnded, "speed=1.2e+01x", openEndedPayload, LIVE);
        YtDlpDownloads.updateProgress(openEnded, "progress=continue", openEndedPayload, LIVE);
        assertEquals("downloading", openEnded.getString("status"));
        assertEquals("1.2e+01x", openEnded.getString("speed"));
        assertTrue(openEnded.isNull("eta"));

        // Split playlists preserve the shown part's multiplier speed when no byte-rate speed is present
        JSONObject otherFfmpeg = new JSONObject().put("status", "downloading").put("speed", "2.0x").put("playlistIndex", 2);
        openEnded.put("playlistIndex", 1);
        JSONObject splitRecord = new JSONObject();
        YtDlpDownloads.showProgress(splitRecord, Arrays.asList(otherFfmpeg, openEnded), null);
        assertEquals("1.2e+01x", splitRecord.getString("speed"));

        // Parts of a split playlist keep their own live state, and the row shows the recording
        // even after an earlier video, so it cannot be paused
        JSONObject live = new JSONObject().put("status", "preparing").put("percent", 0);
        YtDlpDownloads.updateProgress(live, "__OPENTUBEX_PREPARING__:ccccccccccc\t3\t3\t\"Live stream\"");
        YtDlpDownloads.updateProgress(live, LIVE + "True", null, LIVE);
        YtDlpDownloads.updateProgress(live, "out_time_us=5000000");
        YtDlpDownloads.updateProgress(live, "progress=continue");
        JSONObject combined = new JSONObject();
        YtDlpDownloads.showProgress(combined, Arrays.asList(live, part), null);
        assertTrue(combined.getBoolean("live"));
        assertEquals(3, combined.getInt("playlistIndex"));
        assertEquals(5, combined.getDouble("recordedSeconds"), 0);

        // An ended stream that is processing doesn't hide the stop button of one still recording
        JSONObject ended = new JSONObject().put("status", "preparing").put("percent", 0);
        YtDlpDownloads.updateProgress(ended, "__OPENTUBEX_PREPARING__:ddddddddddd\t1\t3\t\"Ended stream\"");
        YtDlpDownloads.updateProgress(ended, LIVE + "True", null, LIVE);
        YtDlpDownloads.updateProgress(ended, "__OPENTUBEX_PROCESSING__:Merger\tstarted");
        YtDlpDownloads.showProgress(combined, Arrays.asList(ended, part, live), null);
        assertEquals("downloading", combined.getString("status"));
        assertEquals(3, combined.getInt("playlistIndex"));
    }

    @Test public void partsNameWhatYtDlpDoesBetweenAndAfterTransfers() throws Exception {
        JSONObject part = new JSONObject().put("status", "preparing").put("percent", 0);
        YtDlpDownloads.updateProgress(part, "[youtube] Extracting URL: https://www.youtube.com/watch?v=aaaaaaaaaaa");
        YtDlpDownloads.updateProgress(part, "\u001b[0;33m[youtube] aaaaaaaaaaa: Downloading webpage\u001b[0m\r");
        assertEquals("preparing", part.getString("status"));
        assertEquals("[youtube] aaaaaaaaaaa: Downloading webpage", part.getString("output"));
        assertFalse(part.has("step"));
        long preparingSince = part.getLong("stepStartedAt");

        // A merged format downloads its video and then its audio stream
        YtDlpDownloads.updateProgress(part, "__OPENTUBEX_DOWNLOAD__:downloading\t50.0%\t2MiB/s\t00:05\tavc1.640028\tnone");
        assertEquals("video", part.getString("step"));
        assertFalse(part.has("output"));
        part.put("stepStartedAt", preparingSince - 1000);
        YtDlpDownloads.updateProgress(part, "__OPENTUBEX_DOWNLOAD__:downloading\t60.0%\t2MiB/s\t00:04\tavc1.640028\tnone");
        assertEquals("the same step keeps its start", preparingSince - 1000, part.getLong("stepStartedAt"));
        YtDlpDownloads.updateProgress(part, "__OPENTUBEX_DOWNLOAD__:downloading\t5.0%\t2MiB/s\t00:05\tnone\tmp4a.40.2");
        assertEquals("audio", part.getString("step"));
        assertTrue("the next stream restarts the time", part.getLong("stepStartedAt") >= preparingSince);
        YtDlpDownloads.updateProgress(part, "__OPENTUBEX_DOWNLOAD__:downloading\t5.0%\t2MiB/s\t00:05\tavc1\tmp4a.40.2");
        assertFalse(part.has("step"));

        // A retry stops the progress reports, so its line shows until they resume
        YtDlpDownloads.updateProgress(part, "[download] Got error: HTTP Error 403: Forbidden. Retrying (1/10)...");
        assertEquals("downloading", part.getString("status"));
        assertEquals("[download] Got error: HTTP Error 403: Forbidden. Retrying (1/10)...", part.getString("output"));

        YtDlpDownloads.updateProgress(part, "__OPENTUBEX_PROCESSING__:Merger\tstarted");
        YtDlpDownloads.updateProgress(part, "[Merger] Merging formats into \"Video.mp4\"");
        assertEquals("processing", part.getString("status"));
        assertEquals("Merger", part.getString("step"));
        assertEquals("[Merger] Merging formats into \"Video.mp4\"", part.getString("output"));
        // Custom --print arguments cannot put arbitrary text into the step
        YtDlpDownloads.updateProgress(part, "__OPENTUBEX_PROCESSING__:<b>\tstarted");
        assertFalse(part.has("step"));
        // Downloads queued before an update still report processing without a name
        YtDlpDownloads.updateProgress(part, "__OPENTUBEX_PROCESSING__");
        assertEquals("processing", part.getString("status"));

        // The next video of a playlist is extracted after the previous one was processed
        YtDlpDownloads.updateProgress(part, "__OPENTUBEX_PROCESSING__:MoveFiles\tfinished");
        YtDlpDownloads.updateProgress(part, "[youtube] Extracting URL: https://www.youtube.com/watch?v=bbbbbbbbbbb");
        assertEquals("preparing", part.getString("status"));
        assertFalse(part.has("step"));

        // FFmpeg's progress keys are neither output nor kept in the log
        assertFalse(YtDlpDownloads.isOutputLine("out_time_ms=1000"));
        assertFalse(YtDlpDownloads.isOutputLine("[download]  45.0% of 10MiB at 2MiB/s ETA 00:05"));
        assertEquals(300, YtDlpDownloads.cleanOutputLine(new String(new char[400]).replace('\0', 'a'), 300).length());

        // The row shows the earliest part's phase details, and each video its step
        JSONObject other = new JSONObject().put("status", "processing").put("step", "EmbedThumbnail")
            .put("currentVideoId", "ccccccccccc").put("playlistIndex", 2);
        part.put("currentVideoId", "bbbbbbbbbbb").put("playlistIndex", 1);
        JSONObject record = new JSONObject().put("step", "Merger").put("output", "old");
        YtDlpDownloads.showProgress(record, Arrays.asList(part, other), null);
        assertFalse(record.has("step"));
        assertEquals("[youtube] Extracting URL: https://www.youtube.com/watch?v=bbbbbbbbbbb", record.getString("output"));
        assertEquals(part.getLong("stepStartedAt"), record.getLong("stepStartedAt"));
        assertEquals("EmbedThumbnail", record.getJSONArray("activeVideos").getJSONObject(1).getString("step"));
    }

    @Test public void roundedPercentageDoesNotFinishTheTransfer() throws Exception {
        JSONObject record = new JSONObject();
        YtDlpDownloads.updateProgress(record, "__OPENTUBEX_DOWNLOAD__:downloading\t100.0%\t1MiB/s\t00:00");
        assertEquals("downloading", record.getString("status"));
        YtDlpDownloads.updateProgress(record, "__OPENTUBEX_DOWNLOAD__:downloading\tUnknown %\t Unknown B/s\tUnknown");
        assertEquals(0, record.getDouble("percent"), 0);
    }

    @Test public void bridgeAcceptsPhaseReportingArguments() {
        JSONArray args = new JSONArray().put("--no-simulate").put("--print").put("video:__OPENTUBEX_PREPARING__:%(id)s\t%(playlist_index|)s\t%(playlist_count,n_entries|)s\t%(title)j")
            .put("--progress-template").put("postprocess:__OPENTUBEX_PROCESSING__:%(progress.postprocessor)s\t%(progress.status)s");
        assertEquals(5, YtDlpArguments.validate(args).size());
    }

    @Test public void splitPlaylistsShowTheEarliestVideoWithTheCombinedSpeed() throws Exception {
        List<String> remoteArgs = Arrays.asList("--no-playlist", "https://www.youtube.com/playlist?list=PL1234567890");
        JSONObject remote = new JSONObject().put("isPlaylist", true);
        assertEquals(Arrays.asList(
            Arrays.asList("--no-playlist", "--playlist-items", "1::2", "https://www.youtube.com/playlist?list=PL1234567890"),
            Arrays.asList("--no-playlist", "--playlist-items", "2::2", "https://www.youtube.com/playlist?list=PL1234567890")
        ), YtDlpDownloads.splitArguments(remoteArgs, remote, 2));
        JSONArray videoIds = new JSONArray().put("aaaaaaaaaaa").put("bbbbbbbbbbb").put("ccccccccccc");
        List<String> localArgs = Arrays.asList("-S", "res:720", "https://www.youtube.com/watch?v=aaaaaaaaaaa",
            "https://www.youtube.com/watch?v=bbbbbbbbbbb", "https://www.youtube.com/watch?v=ccccccccccc");
        JSONObject local = new JSONObject().put("isPlaylist", true).put("videoIds", videoIds);
        assertEquals(Arrays.asList(
            Arrays.asList("-S", "res:720", "--autonumber-start", "1", "https://www.youtube.com/watch?v=aaaaaaaaaaa"),
            Arrays.asList("-S", "res:720", "--autonumber-start", "2", "https://www.youtube.com/watch?v=bbbbbbbbbbb", "https://www.youtube.com/watch?v=ccccccccccc")
        ), YtDlpDownloads.splitArguments(localArgs, local, 2));
        assertEquals(Arrays.asList(localArgs), YtDlpDownloads.splitArguments(localArgs, new JSONObject(), 3));

        JSONObject first = new JSONObject();
        JSONObject second = new JSONObject();
        YtDlpDownloads.updateProgress(first, "__OPENTUBEX_PREPARING__:ccccccccccc\t\t\t\"Third\"");
        YtDlpDownloads.updateProgress(first, "__OPENTUBEX_DOWNLOAD__:downloading\t40.0%\t  1.50MiB/s\t00:10");
        YtDlpDownloads.updateProgress(second, "__OPENTUBEX_PREPARING__:bbbbbbbbbbb\t\t\t\"Second\"");
        YtDlpDownloads.updateProgress(second, "__OPENTUBEX_DOWNLOAD__:downloading\t20.0%\t512.00KiB/s\t00:30");
        JSONObject record = new JSONObject();
        YtDlpDownloads.showProgress(record, Arrays.asList(first, second), videoIds);
        assertEquals("bbbbbbbbbbb", record.getString("currentVideoId"));
        assertEquals(20, record.getDouble("percent"), 0);
        assertEquals("00:30", record.getString("eta"));
        assertEquals("2.00MiB/s", record.getString("speed"));
        // Every part's video is listed in playlist order with its own progress
        JSONArray activeVideos = record.getJSONArray("activeVideos");
        assertEquals(2, activeVideos.length());
        assertEquals("Second", activeVideos.getJSONObject(0).getString("title"));
        assertEquals(20, activeVideos.getJSONObject(0).getDouble("percent"), 0);
        assertEquals("ccccccccccc", activeVideos.getJSONObject(1).getString("videoId"));
        assertEquals(40, activeVideos.getJSONObject(1).getDouble("percent"), 0);
        second.put("done", true);
        YtDlpDownloads.showProgress(record, Arrays.asList(first, second), videoIds);
        assertEquals("Third", record.getString("currentTitle"));
        assertEquals("1.50MiB/s", record.getString("speed"));
    }
}
