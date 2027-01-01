package org.opentubex.app;

import static org.junit.Assert.*;

import android.content.Context;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class SubscriptionRefreshResultStoreTest {
    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    private final File directory = new File(context.getFilesDir(), "subscription-refresh-results");
    private final String profileId = "store-test-" + UUID.randomUUID();
    private final String slotName = UUID.nameUUIDFromBytes(
        (profileId + "\nvideos\nUCchannel").getBytes(StandardCharsets.UTF_8)
    ).toString();
    private final File resultFile = new File(directory, slotName + ".json");

    @After
    public void deleteSlot() throws Exception {
        resultFile.delete();
        new File(directory, slotName + ".fingerprint").delete();
        // It would still list the deleted file for the next test
        forgetIndex();
    }

    /** The index is built once per process; the next use rebuilds it as a fresh process would. */
    private static void forgetIndex() throws Exception {
        Field index = SubscriptionRefreshResultStore.class.getDeclaredField("index");
        index.setAccessible(true);
        synchronized (SubscriptionRefreshResultStore.class) { index.set(null, null); }
    }

    private static JSONObject payload(String title, String tracking) throws Exception {
        return new JSONObject().put("backgroundFormat", "local").put("data", new JSONObject()
            .put("responseContext", new JSONObject().put("visitorData", tracking))
            .put("contents", new JSONObject().put("title", title).put("trackingParams", tracking)));
    }

    private void write(JSONObject payload, long timestamp) throws Exception {
        SubscriptionRefreshResultStore.writeChannel(context, profileId, "videos", new SubscriptionRefreshResultStore.ChannelPayload("UCchannel", payload), timestamp);
    }

    private JSONObject saved() throws Exception {
        return new JSONObject(new String(Files.readAllBytes(resultFile.toPath()), StandardCharsets.UTF_8));
    }

    @Test
    public void unchangedFeedsAreNotQueuedAgainForImport() throws Exception {
        write(payload("Video", "first"), 1000);
        JSONObject pending = saved();
        SubscriptionRefreshResultIndex.Header header = SubscriptionRefreshResultStore.readHeader(resultFile);
        assertEquals(pending.getString("id"), header.id());
        assertEquals("videos", header.feedType());

        write(payload("Video", "second"), 2000);
        assertEquals("an unchanged pending result keeps its place in the import queue",
            pending.getString("id"), saved().getString("id"));
        assertEquals(1000, saved().getLong("timestamp"));

        assertTrue(SubscriptionRefreshResultStore.acknowledge(context, pending.getString("id"), false));
        write(payload("Video", "third"), 3000);
        assertFalse("an imported unchanged feed is not imported again", resultFile.exists());

        write(payload("Renamed video", "fourth"), 4000);
        assertEquals(4000, saved().getLong("timestamp"));
        assertEquals("Renamed video", saved().getJSONObject("payload").getJSONObject("data")
            .getJSONObject("contents").getString("title"));
    }

    private List<JSONObject> readOwn(String feedType) throws Exception {
        JSONArray results = SubscriptionRefreshResultStore.readNext(context, feedType, 1000);
        List<JSONObject> own = new ArrayList<>();
        for (int i = 0; i < results.length(); i++) {
            if (profileId.equals(results.getJSONObject(i).optString("profileId"))) own.add(results.getJSONObject(i));
        }
        return own;
    }

    @Test
    public void theAppReadsTheResultsOfOneFeedAtATimeWithoutTheirResponses() throws Exception {
        write(payload("Video", "first"), 1000);
        SubscriptionRefreshResultStore.writeCompletion(context, profileId, "shorts", 2000);
        SubscriptionRefreshResultStore.writeCompletion(context, profileId, "videos", 3000);

        List<JSONObject> videos = readOwn("videos");
        assertEquals(2, videos.size());
        JSONObject channel = videos.get(0);
        assertEquals("channel", channel.getString("kind"));
        assertEquals("UCchannel", channel.getString("channelId"));
        assertEquals(1000, channel.getLong("timestamp"));
        assertFalse("the response stays out of the bridge message", channel.has("payload"));
        assertEquals(resultFile.getAbsolutePath(), channel.getString("payloadPath"));
        assertEquals("completion", videos.get(1).getString("kind"));
        List<JSONObject> shorts = readOwn("shorts");
        assertEquals(1, shorts.size());
        assertEquals("completion", shorts.get(0).getString("kind"));

        assertTrue(SubscriptionRefreshResultStore.acknowledge(context,
            Arrays.asList(channel.getString("id"), videos.get(1).getString("id"), shorts.get(0).getString("id")),
            Collections.singleton(channel.getString("id"))));
        assertTrue(readOwn("videos").isEmpty());
        assertTrue(readOwn("shorts").isEmpty());
        write(payload("Video", "second"), 4000);
        assertEquals("the skipped feed is queued again", 4000, saved().getLong("timestamp"));
    }

    @Test
    public void aSkippedResultQueuesItsUnchangedFeedAgain() throws Exception {
        write(payload("Video", "first"), 1000);
        assertTrue(SubscriptionRefreshResultStore.acknowledge(context, saved().getString("id"), true));
        assertFalse(resultFile.exists());

        write(payload("Video", "second"), 2000);
        assertEquals("the app never imported the skipped feed", 2000, saved().getLong("timestamp"));
    }

    @Test
    public void clearingAChannelsCacheQueuesItsUnchangedFeedAgain() throws Exception {
        write(payload("Video", "first"), 1000);
        assertTrue(SubscriptionRefreshResultStore.acknowledge(context, saved().getString("id"), false));

        assertTrue(SubscriptionRefreshResultStore.forgetFingerprints(context, Collections.singleton("UCother")));
        write(payload("Video", "second"), 2000);
        assertFalse("another channel's cache clear keeps this fingerprint", resultFile.exists());

        assertTrue(SubscriptionRefreshResultStore.forgetFingerprints(context, Collections.singleton("UCchannel")));
        write(payload("Video", "third"), 3000);
        assertEquals(3000, saved().getLong("timestamp"));

        assertTrue(SubscriptionRefreshResultStore.acknowledge(context, saved().getString("id"), false));
        assertTrue(SubscriptionRefreshResultStore.forgetFingerprints(context, null));
        write(payload("Video", "fourth"), 4000);
        assertEquals("clearing the whole cache forgets every fingerprint", 4000, saved().getLong("timestamp"));
    }

    @Test
    public void resultsWithoutALeadingIdAreStillIndexed() throws Exception {
        assertTrue(directory.isDirectory() || directory.mkdirs());
        String id = "0000000000001-" + UUID.randomUUID();
        Files.write(resultFile.toPath(), ("{\"kind\":\"completion\",\"id\":\"" + id + "\",\"feedType\":\"shorts\"}").getBytes(StandardCharsets.UTF_8));
        SubscriptionRefreshResultIndex.Header header = SubscriptionRefreshResultStore.readHeader(resultFile);
        assertEquals(id, header.id());
        assertEquals("shorts", header.feedType());
    }

    @Test
    public void openingTheStoreDeletesInterruptedWritesAndDamagedResults() throws Exception {
        assertTrue(directory.isDirectory() || directory.mkdirs());
        File interrupted = new File(directory, "0000000000000-" + UUID.randomUUID() + ".tmp");
        Files.write(interrupted.toPath(), "{\"partial\":".getBytes(StandardCharsets.UTF_8));
        File fingerprint = new File(directory, slotName + ".fingerprint");
        Files.write(resultFile.toPath(), "{\"partial\":".getBytes(StandardCharsets.UTF_8));
        Files.write(fingerprint.toPath(), "UCchannel\nfingerprint".getBytes(StandardCharsets.UTF_8));
        forgetIndex();

        SubscriptionRefreshResultStore.readNext(context, null, 1);
        assertFalse(interrupted.exists());
        assertFalse("a damaged result does not stop the import", resultFile.exists());
        assertFalse("the next refresh writes the damaged feed again", fingerprint.exists());
    }
}
