package org.opentubex.app;

import static org.junit.Assert.*;

import android.content.Context;
import android.net.Uri;
import android.provider.DocumentsContract;
import androidx.documentfile.provider.DocumentFile;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.TimeZone;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class AutomaticThumbnailSavingTest {
    private static final String CHANNEL_ID = "UC0000000000000000000000";

    @Test public void closedAppRefreshSavesNewUploadsOnceIntoTheChosenFolder() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String authority = InstrumentationRegistry.getInstrumentation().getContext().getPackageName() + ".documents";
        Uri root = DocumentsContract.buildTreeDocumentUri(authority, "root");
        YtDlpDownloadsTest.grant(context, root);
        DocumentFile folder = DocumentFile.fromTreeUri(context, root).createDirectory(UUID.randomUUID().toString());
        assertNotNull(folder);
        Uri folderUri = DocumentsContract.buildTreeDocumentUri(authority, DocumentsContract.getDocumentId(folder.getUri()));
        YtDlpDownloadsTest.grant(context, folderUri);
        File record = new File(context.getCacheDir(), "saved-thumbnails-" + UUID.randomUUID() + ".json");
        try {
            SavedThumbnails saved = new SavedThumbnails(context, record);
            long now = 2_000_000_000_000L;
            JSONObject thumbnails = new JSONObject()
                .put("folder", folderUri.toString())
                .put("pattern", "%c - %v [%i] %Y")
                .put("baseUrl", "https://i.ytimg.com")
                .put("channels", new JSONObject().put(CHANNEL_ID, new JSONObject()
                    .put("name", "Channel 0")
                    .put("rule", new JSONObject().put("enabledAt", now - 7_200_000).put("includeVideos", true))));
            JSONArray videos = new JSONArray()
                .put(new JSONObject().put("videoId", "freshvideo0").put("title", "Fresh video: part 1/2").put("published", (now - 3_600_000) / 1000))
                .put(new JSONObject().put("videoId", "oldervideo0").put("title", "Older video").put("published", (now - 10_800_000) / 1000));
            byte[] image = "thumbnail".getBytes(StandardCharsets.UTF_8);
            List<String> requested = new ArrayList<>();
            AutomaticThumbnails.Fetcher fetcher = (url, authorization) -> {
                requested.add(url);
                assertNull("Only the configured instance receives credentials", authorization);
                return url.contains("maxresdefault")
                    ? new AutomaticThumbnails.Image(new byte[0], "image/jpeg", 120, 90)
                    : new AutomaticThumbnails.Image(image, "image/jpeg", 640, 480);
            };

            assertEquals(1, AutomaticThumbnails.save(saved, thumbnails, "https://invidious.example", "Basic secret",
                CHANNEL_ID, "videos", videos, now, TimeZone.getTimeZone("UTC"), fetcher));
            DocumentFile[] files = folder.listFiles();
            assertEquals(1, files.length);
            assertEquals("Channel 0 - Fresh video： part 1／2 [freshvideo0] 2033.jpg", files[0].getName());
            try (InputStream input = context.getContentResolver().openInputStream(files[0].getUri())) {
                assertArrayEquals(image, YtDlpFiles.read(input, 1024));
            }

            // The record outlives the process, and the app's automatic saves skip the video too.
            SavedThumbnails restarted = new SavedThumbnails(context, record);
            assertTrue(restarted.has("freshvideo0"));
            requested.clear();
            assertEquals(0, AutomaticThumbnails.save(restarted, thumbnails, "", null, CHANNEL_ID, "videos", videos, now, TimeZone.getTimeZone("UTC"), fetcher));
            assertTrue(requested.isEmpty());
            assertNull(restarted.save("freshvideo0", folderUri.toString(), "Again.jpg", "image/jpeg", image, true));
            assertEquals(1, folder.listFiles().length);

            // Media from other sites is recorded by its address.
            String externalId = "https://media.example/videos/1?part=2";
            assertTrue(SavedThumbnails.isVideoId(externalId));
            assertFalse(SavedThumbnails.isVideoId("../freshvideo0"));
            Uri external = restarted.save(externalId, folderUri.toString(), "External.jpg", "image/jpeg", image, false);
            assertNotNull(external);
            assertTrue(new SavedThumbnails(context, record).has(externalId));
            assertTrue(DocumentFile.fromSingleUri(context, external).delete());

            // Videos that earlier builds recorded in localStorage are skipped too, after a restart.
            restarted.importRecords(new JSONObject().put("oldsaved000", now - 1).put("freshvideo0", 1).put("invalid", 1));
            SavedThumbnails imported = new SavedThumbnails(context, record);
            assertTrue(imported.has("oldsaved000"));
            assertTrue(imported.has("freshvideo0"));
            assertNull(imported.save("oldsaved000", folderUri.toString(), "Again.jpg", "image/jpeg", image, true));
            assertEquals(1, folder.listFiles().length);

            // Before Android 11, an interrupted write of an earlier build left only AtomicFile's backup.
            assertTrue(record.renameTo(new File(record.getPath() + ".bak")));
            new SavedThumbnails(context, record).importRecords(new JSONObject().put("latersaved0", now));
            SavedThumbnails restored = new SavedThumbnails(context, record);
            assertTrue(restored.has("freshvideo0"));
            assertTrue(restored.has("latersaved0"));
        } finally {
            for (DocumentFile file : folder.listFiles()) file.delete();
            folder.delete();
            record.delete();
        }
    }
}
