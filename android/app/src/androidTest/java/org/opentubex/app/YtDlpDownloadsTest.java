package org.opentubex.app;

import static java.util.Arrays.asList;

import android.content.Context;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.provider.DocumentsContract;
import androidx.documentfile.provider.DocumentFile;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import static org.junit.Assert.*;

public class YtDlpDownloadsTest {
    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    private final File state = new File(context.getCacheDir(), "yt-dlp-test-" + UUID.randomUUID());
    private DocumentFile folder;
    private String folderUri;

    @Before public void createFolders() throws Exception {
        assertTrue(state.mkdirs());
        Uri root = treeUri("root");
        grant(context, root);
        folder = DocumentFile.fromTreeUri(context, root).createDirectory(UUID.randomUUID().toString());
        assertNotNull(folder);
        Uri uri = treeUri(DocumentsContract.getDocumentId(folder.getUri()));
        grant(context, uri);
        folderUri = uri.toString();
    }

    @After public void deleteFolders() {
        if (folder != null) folder.delete();
        YtDlpFiles.deleteTree(state);
    }

    @Test public void queueResumesPersistsExportsAndDeletesPlayableMedia() throws Exception {
        Context test = InstrumentationRegistry.getInstrumentation().getContext();
        YtDlpFiles.write(new File(state, "yt-dlp-downloads.json"), new JSONObject().put("counter", System.currentTimeMillis()).toString().getBytes(StandardCharsets.UTF_8));
        YtDlpDownloads queue = new YtDlpDownloads(context, state, () -> {});
        Thread running = null;
        try (FixtureServer server = new FixtureServer(test)) {
            JSONObject config = new JSONObject().put("enabled", true).put("folder", folderUri).put("concurrency", 1);
            JSONObject payload = new JSONObject().put("mode", "video").put("videoId", "___________").put("title", "Queue test")
                .put("chapter", new JSONObject().put("number", 1).put("title", "test"));
            JSONArray args = new JSONArray(asList("--output", "demo.%(ext)s", "--write-info-json", "--limit-rate", "20K", server.url()));
            long id = queue.add(payload, args, config, -1).getLong("id");
            long second = queue.add(payload, args, config, -1).getLong("id");
            assertEquals(asList(id), queue.claim());
            running = new Thread(() -> queue.run(id));
            running.start();
            long deadline = System.currentTimeMillis() + 60000;
            while (queue.list().getJSONObject(0).optDouble("percent") < 1 && running.isAlive() && System.currentTimeMillis() < deadline) Thread.sleep(50);
            assertTrue("Download failed before pause: " + queue.list(), running.isAlive());
            assertTrue(queue.control(id, "pause", 0));
            running.join(5000);
            assertFalse(running.isAlive());
            assertEquals("paused", queue.list().getJSONObject(0).getString("status"));
            assertTrue(queue.control(second, "cancel", 0));
            assertTrue(queue.control(id, "resume", 0));
            // Reconstruct ownership as after an Android process restart; the same partial file remains.
            YtDlpDownloads resumed = new YtDlpDownloads(context, state, () -> {});
            assertEquals(asList(id), resumed.claim());
            resumed.run(id);
            JSONObject completed = resumed.list().getJSONObject(0);
            assertEquals(completed.toString(), "completed", completed.getString("status"));
            assertTrue("Resume did not use the partial file", server.rangeRequests.get() > 0);
            assertEquals(1, completed.getJSONArray("files").length());
            assertEquals("The file must be named after its chapter", "Queue test", completed.getJSONArray("files").getJSONObject(0).getString("title"));
            Uri uri = Uri.parse(completed.getJSONArray("files").getJSONObject(0).getString("path"));
            assertEquals("Open the media rather than its JSON sidecar", uri, resumed.firstFile(id));
            MediaMetadataRetriever media = new MediaMetadataRetriever();
            try {
                media.setDataSource(context, uri);
                assertTrue(Long.parseLong(media.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)) > 0);
            } finally { media.release(); }
            YtDlpDownloads persisted = new YtDlpDownloads(context, state, () -> {});
            assertEquals("available", persisted.list().getJSONObject(0).getString("availability"));
            assertEquals(2, folder.listFiles().length);
            assertEquals(1, persisted.remove(new JSONArray().put(id)).length());
            assertEquals(0, folder.listFiles().length);
            assertEquals(1, persisted.list().length());
        } finally {
            queue.cancelAll();
            if (running != null) { running.interrupt(); running.join(5000); }
        }
    }

    @Test public void deletesOnlyPartialFilesNoDownloadCanContinueFrom() throws Exception {
        File staging = new File(state, "yt-dlp-downloads");
        JSONArray records = new JSONArray();
        String[] statuses = {"queued", "paused", "failed", "cancelled", "completed"};
        for (int id = 1; id <= statuses.length; id++) records.put(new JSONObject().put("id", id).put("status", statuses[id - 1]));
        YtDlpFiles.write(new File(state, "yt-dlp-downloads.json"), new JSONObject().put("counter", 7).put("records", records).toString().getBytes(StandardCharsets.UTF_8));
        // Download 6 has no record anymore, and an earlier deletion left one folder behind.
        for (String name : asList("1", "2", "3", "4", "5", "6", "discarded-4-1")) {
            File part = new File(new File(staging, name), "temp/video.f399.mp4.part");
            assertTrue(part.getParentFile().mkdirs());
            YtDlpFiles.write(part, new byte[16]);
        }
        YtDlpDownloads queue = new YtDlpDownloads(context, state, () -> {});
        queue.deletePartialFiles(false);
        assertEquals("Queued, paused and failed downloads keep theirs", asList("1", "2", "3"), sorted(staging.list()));
        queue.deletePartialFiles(true);
        assertEquals(asList("1", "2"), sorted(staging.list()));
        assertTrue(queue.control(1, "cancel", 0));
        long deadline = System.currentTimeMillis() + 5000;
        while (staging.list().length > 1 && System.currentTimeMillis() < deadline) Thread.sleep(20);
        assertEquals("A canceled download's files go", asList("2"), sorted(staging.list()));
    }

    @Test public void cancelingARunningDownloadDeletesItsPartialFiles() throws Exception {
        YtDlpDownloads queue = new YtDlpDownloads(context, state, () -> {});
        Thread running = null;
        try (FixtureServer server = new FixtureServer(InstrumentationRegistry.getInstrumentation().getContext())) {
            JSONObject config = new JSONObject().put("enabled", true).put("folder", folderUri);
            JSONObject payload = new JSONObject().put("mode", "video").put("videoId", "___________");
            JSONArray args = new JSONArray(asList("--output", "demo.%(ext)s", "--limit-rate", "20K", server.url()));
            long id = queue.add(payload, args, config, -1).getLong("id");
            assertEquals(asList(id), queue.claim());
            running = new Thread(() -> queue.run(id));
            running.start();
            File staging = new File(state, "yt-dlp-downloads/" + id);
            long deadline = System.currentTimeMillis() + 60000;
            while (queue.list().getJSONObject(0).optDouble("percent") < 1 && running.isAlive() && System.currentTimeMillis() < deadline) Thread.sleep(50);
            assertTrue("Download failed before it was canceled: " + queue.list(), running.isAlive());
            assertTrue(staging.exists());
            assertTrue(queue.control(id, "cancel", 0));
            running.join(10000);
            assertFalse(running.isAlive());
            assertEquals("cancelled", queue.list().getJSONObject(0).getString("status"));
            assertArrayEquals(new String[0], new File(state, "yt-dlp-downloads").list());
        } finally {
            queue.cancelAll();
            if (running != null) { running.interrupt(); running.join(5000); }
        }
    }

    private static List<String> sorted(String[] names) {
        List<String> list = new java.util.ArrayList<>(asList(names));
        java.util.Collections.sort(list);
        return list;
    }

    @Test public void failedPlaylistExportsSuccessfulEntriesAndRetryDoesNotDuplicateThem() throws Exception {
        YtDlpDownloads queue = new YtDlpDownloads(context, state, () -> {});
        try (FixtureServer server = new FixtureServer(InstrumentationRegistry.getInstrumentation().getContext())) {
            // The folder of the template is used instead of the configured one, also by the retries
            JSONObject config = new JSONObject().put("enabled", true).put("folder", "");
            JSONObject payload = new JSONObject().put("mode", "video").put("videoId", "___________").put("folder", folderUri);
            JSONArray args = new JSONArray(asList("--output", "%(id)s.%(ext)s", server.url(), server.url().replace("demo.webm", "missing.webm")));
            long id = queue.add(payload, args, config, -1).getLong("id");
            assertEquals(asList(id), queue.claim());
            queue.run(id);
            JSONObject failed = queue.list().getJSONObject(0);
            assertEquals("failed", failed.getString("status"));
            assertEquals("Completed entries must remain playable after a playlist error", 1, failed.getJSONArray("files").length());
            assertNotNull(queue.firstFile(id));
            assertEquals(1, folder.listFiles().length);
            assertEquals(id, queue.add(payload, args, config, id).getLong("id"));
            assertEquals(asList(id), queue.claim());
            queue.run(id);
            assertEquals(1, queue.list().getJSONObject(0).getJSONArray("files").length());
            assertEquals("Retry must reuse exported entries", 1, folder.listFiles().length);
            long size = queue.list().getJSONObject(0).getLong("sizeBytes");
            assertTrue(folder.listFiles()[0].delete());
            assertEquals(id, queue.add(payload, args, config, id).getLong("id"));
            assertEquals(asList(id), queue.claim());
            queue.run(id);
            JSONObject replaced = queue.list().getJSONObject(0);
            assertEquals("Retry must replace a deleted export", "available", replaced.getString("availability"));
            assertEquals(1, replaced.getJSONArray("destinations").length());
            assertEquals(1, replaced.getJSONArray("files").length());
            assertEquals("Replacement must not double-count bytes", size, replaced.getLong("sizeBytes"));
            assertNotNull(queue.firstFile(id));
            assertEquals(1, queue.remove(new JSONArray().put(id)).length());
            assertEquals(0, folder.listFiles().length);
        } finally { queue.cancelAll(); }
    }

    @Test public void retriedLocalPlaylistKeepsTheFileNamesOfEntriesAfterAFailedOne() throws Exception {
        YtDlpDownloads queue = new YtDlpDownloads(context, state, () -> {});
        try (FixtureServer server = new FixtureServer(InstrumentationRegistry.getInstrumentation().getContext())) {
            JSONObject config = new JSONObject().put("enabled", true).put("folder", folderUri);
            JSONObject payload = new JSONObject().put("mode", "video").put("videoId", "").put("isPlaylist", true)
                .put("videoIds", new JSONArray(asList("aaaaaaaaaaa", "bbbbbbbbbbb")));
            // Like a local playlist's arguments from src/ytDlpArguments.js, whose first video fails at first.
            JSONArray args = new JSONArray(asList("--output", "%(opentubex_playlist_index)03d.%(ext)s",
                "--parse-metadata", YtDlpArguments.LOCAL_PLAYLIST_INDEX_METADATA,
                server.url().replace("demo.webm", "missing.webm") + "?index=1", server.url() + "?index=2"));
            long id = queue.add(payload, args, config, -1).getLong("id");
            assertEquals(asList(id), queue.claim());
            queue.run(id);
            assertEquals(1, queue.list().getJSONObject(0).getJSONArray("files").length());
            server.missingAvailable = true;
            assertEquals(id, queue.add(payload, args, config, id).getLong("id"));
            assertEquals(asList(id), queue.claim());
            queue.run(id);
            JSONObject completed = queue.list().getJSONObject(0);
            assertEquals(completed.toString(), "completed", completed.getString("status"));
            assertEquals(completed.toString(), 2, completed.getJSONArray("files").length());
            // The fixture serves the same media for both, so compare which entry each file holds.
            java.util.Map<String, String> names = new java.util.TreeMap<>();
            JSONArray files = completed.getJSONArray("files");
            for (int i = 0; i < files.length(); i++) {
                JSONObject file = files.getJSONObject(i);
                names.put(DocumentFile.fromSingleUri(context, Uri.parse(file.getString("path"))).getName(), file.getString("videoId"));
            }
            assertEquals(2, folder.listFiles().length);
            java.util.Map<String, String> expected = new java.util.TreeMap<>();
            expected.put("001.webm", "missing");
            expected.put("002.webm", "demo");
            assertEquals("The first video must not take the second one's file name", expected, names);
            assertEquals(1, queue.remove(new JSONArray().put(id)).length());
        } finally { queue.cancelAll(); }
    }

    @Test public void concurrentProcessesKeepTheCookiesEachOfThemReceived() throws Exception {
        File cookies = new File(state, "cookies.txt");
        try (FixtureServer server = new FixtureServer(InstrumentationRegistry.getInstrumentation().getContext())) {
            YtDlpFiles.write(cookies, ("# Netscape HTTP Cookie File\n" + server.host() + "\tFALSE\t/\tFALSE\t4102444800\tsession\tbefore\n").getBytes(StandardCharsets.UTF_8));
            // Both processes load the cookies when they extract, before either saves them. The one
            // that exits last used to replace the file with its own cookies, losing the other's.
            Exception[] errors = new Exception[2];
            List<Thread> processes = new java.util.ArrayList<>();
            for (int index = 0; index < 2; index++) {
                int part = index;
                Thread process = new Thread(() -> {
                    try {
                        YtDlpRuntime.execute(context, asList("--paths", state.getAbsolutePath(), "--output", part + ".%(ext)s",
                            "--sleep-interval", part == 0 ? "1" : "5", "--cookies", cookies.getAbsolutePath(), server.url() + "?cookie=part" + part), null, null);
                    } catch (Exception error) { errors[part] = error; }
                });
                processes.add(process);
                process.start();
            }
            for (Thread process : processes) process.join();
            for (Exception error : errors) if (error != null) throw error;
            String saved = new String(YtDlpFiles.readFile(cookies), StandardCharsets.UTF_8);
            for (String cookie : asList("\tsession\tbefore\n", "\tpart0\trotated\n", "\tpart1\trotated\n")) assertTrue(saved, saved.contains(cookie));
            assertEquals("Private cookie copies must be removed", 0, context.getCacheDir().listFiles((dir, name) -> name.startsWith("yt-dlp-cookies-") && name.endsWith(".txt")).length);
        }
    }

    @Test public void playlistWithUnavailableEntriesCompletesWithTheirErrors() throws Exception {
        YtDlpDownloads queue = new YtDlpDownloads(context, state, () -> {});
        try (FixtureServer server = new FixtureServer(InstrumentationRegistry.getInstrumentation().getContext())) {
            JSONObject config = new JSONObject().put("enabled", true).put("folder", folderUri);
            JSONObject payload = new JSONObject().put("mode", "video").put("videoId", "").put("isPlaylist", true);
            JSONArray args = new JSONArray(asList("--output", "%(id)s.%(ext)s", server.url().replace("demo.webm", "missing.webm"), server.url()));
            long id = queue.add(payload, args, config, -1).getLong("id");
            assertEquals(asList(id), queue.claim());
            queue.run(id);
            JSONObject completed = queue.list().getJSONObject(0);
            assertEquals(completed.toString(), "completed", completed.getString("status"));
            assertEquals(1, completed.getJSONArray("files").length());
            String error = completed.getString("errorMessage");
            assertTrue(error, error.startsWith("ERROR:") && error.contains("404"));
            assertFalse("Progress lines must not hide the skipped entries", error.contains("[download]"));
            assertFalse("Completed playlists must not keep staging data", new File(new File(state, "yt-dlp-downloads"), Long.toString(id)).exists());
            assertEquals(1, queue.remove(new JSONArray().put(id)).length());
        } finally { queue.cancelAll(); }
    }

    @Test public void playlistPartsDownloadInParallelWithinTheQueueLimit() throws Exception {
        YtDlpDownloads queue = new YtDlpDownloads(context, state, () -> {});
        try (FixtureServer server = new FixtureServer(InstrumentationRegistry.getInstrumentation().getContext())) {
            JSONObject config = new JSONObject().put("enabled", true).put("folder", folderUri).put("concurrency", 2);
            JSONObject payload = new JSONObject().put("mode", "video").put("videoId", "").put("isPlaylist", true)
                .put("videoIds", new JSONArray(asList("aaaaaaaaaaa", "bbbbbbbbbbb")));
            // Like src/ytDlpArguments.js, each part names the video it works on.
            JSONArray args = new JSONArray(asList("--output", "%(autonumber)s.%(ext)s", "--no-simulate", "--print",
                "video:__OPENTUBEX_PREPARING__:%(id)s\t%(playlist_index|)s\t%(playlist_count,n_entries|)s\t%(title)j",
                server.url(), server.url() + "?second"));
            List<JSONObject> published = new java.util.concurrent.CopyOnWriteArrayList<>();
            queue.observe(published::add);
            long id = queue.add(payload, args, config, -1, 2).getLong("id");
            JSONObject single = new JSONObject().put("mode", "video").put("videoId", "___________");
            long next = queue.add(single, new JSONArray(asList("--output", "single.%(ext)s", server.url())), config, -1).getLong("id");
            assertEquals(asList(id), queue.claim());
            assertEquals("The playlist parts must hold both slots", asList(), queue.claim());
            queue.run(id);
            JSONObject completed = null;
            for (int i = 0; i < queue.list().length(); i++) {
                if (queue.list().getJSONObject(i).getLong("id") == id) completed = queue.list().getJSONObject(i);
            }
            assertNotNull(completed);
            assertEquals(completed.toString(), "completed", completed.getString("status"));
            assertEquals("Each part must keep its own autonumber", 2, completed.getJSONArray("files").length());
            boolean listedVideos = false;
            for (JSONObject record : published) {
                JSONArray videos = record.optJSONArray("activeVideos");
                for (int i = 0; videos != null && i < videos.length(); i++) {
                    listedVideos = true;
                    assertFalse(record.toString(), videos.getJSONObject(i).getString("title").isEmpty());
                }
            }
            assertTrue("Split playlists must list the video of each running part", listedVideos);
            assertFalse("Finished downloads must not list running videos", completed.has("activeVideos"));
            assertEquals(2, folder.listFiles().length);
            assertEquals("Finished parts must free their slots", asList(next), queue.claim());
        } finally { queue.cancelAll(); }
    }

    @Test public void interruptedExportReusesItsAllocatedDocument() throws Exception {
        File source = new File(state, "video.webm");
        byte[] content = new byte[1024];
        YtDlpFiles.write(source, content);
        Uri existing = folder.createFile("video/webm", source.getName()).getUri();
        Uri result = YtDlpFiles.export(context, state, source, folderUri, existing.toString(), allocated -> assertEquals(existing, allocated));
        assertEquals(existing, result);
        assertEquals(1, folder.listFiles().length);
        try (InputStream input = context.getContentResolver().openInputStream(result)) { assertArrayEquals(content, YtDlpFiles.read(input, 2048)); }
    }

    @Test public void externalDownloadsDoNotUseConfiguredCookies() throws Exception {
        YtDlpDownloads queue = new YtDlpDownloads(context, state, () -> {});
        JSONObject config = new JSONObject().put("enabled", true).put("folder", folderUri)
            .put("useCookies", true).put("cookies", "/private/session.txt");
        JSONObject payload = new JSONObject().put("mode", "video").put("externalUrl", "http://example.org/video.mp4");
        JSONArray args = new JSONArray(asList("--output", "%(id)s.%(ext)s", "http://example.org/video.mp4"));
        queue.add(payload, args, config, -1);
        JSONObject record = queue.list().getJSONObject(0);
        assertFalse(record.optBoolean("useCookies"));
        assertEquals("", record.optString("cookies"));
    }

    @Test public void translatingOnTheDeviceTurnsOffCaptionTranslationWhenADownloadStarts() throws Exception {
        try (FixtureServer server = new FixtureServer(InstrumentationRegistry.getInstrumentation().getContext())) {
            JSONObject youtube = new JSONObject().put("enabled", true).put("folder", folderUri).put("translateCaptions", true);
            JSONObject onDevice = new JSONObject(youtube.toString()).put("translateCaptions", false);
            JSONObject payload = new JSONObject().put("mode", "video").put("videoId", "___________");
            // The fallback sends caption text to YouTube, so custom arguments cannot turn it back on
            JSONArray args = new JSONArray(asList("--output", "%(id)s.%(ext)s", "--verbose",
                "--extractor-args", "opentubex:caption_translation=on", server.url()));
            YtDlpDownloads queue = new YtDlpDownloads(context, state, () -> {});
            long id = queue.add(payload, args, youtube, -1).getLong("id");
            // Queued before switching to translating on the device
            queue.configure(onDevice);
            assertEquals(asList(id), queue.claim());
            queue.run(id);
            assertEquals(queue.list().toString(), "completed", queue.list().getJSONObject(0).getString("status"));
            String log = queue.log(id).toString();
            assertTrue(log, log.contains("opentubex:caption_translation=on"));
            assertTrue(log, log.indexOf("opentubex:caption_translation=off") > log.indexOf("opentubex:caption_translation=on"));
        }
    }

    @Test public void anAddedTwitchVodKeepsTheUsersFiles() throws Exception {
        Uri media = pick(context, folder.createFile("video/mp4", "stream.mp4"));
        Uri chat = pick(context, folder.createFile("application/json", "stream.json"));
        Uri unsavedChat = pick(context, folder.createFile("application/json", "unsaved.json"));
        Uri otherChat = pick(context, folder.createFile("application/json", "other.json"));
        YtDlpDownloads downloads = new YtDlpDownloads(context, state, () -> {});
        JSONObject vod = new JSONObject().put("videoId", "2000000001").put("title", "An example stream").put("author", "ExampleStreamer")
            .put("duration", 30).put("width", 0).put("startTime", "0:10:00").put("endTime", "never");
        assertThrows(IllegalArgumentException.class, () -> downloads.addLocalTwitchVod(media, "mp4", 5, chat, new JSONObject().put("videoId", "../1")));
        long id = downloads.addLocalTwitchVod(media, "mp4", 5, chat, vod);
        // Adding the file again keeps one entry
        assertEquals(id, downloads.addLocalTwitchVod(media, "mp4", 5, chat, vod));
        // The app keeps its access only to the files that the saved list uses
        assertEquals(Set.of(media, chat), persistedUris(context, folder));
        allowSaving(state, false);
        assertThrows(IllegalStateException.class, () -> downloads.addLocalTwitchVod(media, "mp4", 5, unsavedChat, vod));
        assertEquals(chat.toString(), downloads.list().getJSONObject(0).getString("chatFile"));
        assertEquals(Set.of(media, chat), persistedUris(context, folder));
        allowSaving(state, true);
        assertEquals(id, downloads.addLocalTwitchVod(media, "mp4", 5, otherChat, vod));
        assertEquals(Set.of(media, otherChat), persistedUris(context, folder));
        YtDlpDownloads persisted = new YtDlpDownloads(context, state, () -> {});
        assertEquals(1, persisted.list().length());
        JSONObject record = persisted.list().getJSONObject(0);
        assertEquals("completed", record.getString("status"));
        assertEquals("available", record.getString("availability"));
        assertEquals(otherChat.toString(), record.getString("chatFile"));
        JSONObject payload = record.getJSONObject("retryPayload");
        assertEquals("https://www.twitch.tv/videos/2000000001", payload.getString("externalUrl"));
        assertEquals("0:10:00", payload.getString("startTime"));
        assertEquals("", payload.getString("endTime"));
        JSONObject file = record.getJSONArray("files").getJSONObject(0);
        assertEquals(30, file.getInt("duration"));
        assertFalse(file.has("width"));

        assertEquals(0, persisted.remove(new JSONArray().put(id)).length());
        allowSaving(state, false);
        assertThrows(IllegalStateException.class, () -> persisted.clear(new JSONArray().put(id)));
        assertEquals(1, persisted.list().length());
        assertEquals(Set.of(media, otherChat), persistedUris(context, folder));
        allowSaving(state, true);
        assertEquals(1, persisted.clear(new JSONArray().put(id)).length());
        assertEquals(0, persisted.list().length());
        assertEquals(Set.of(), persistedUris(context, folder));
        // An import can't replace it. Android 8 needs newly picked files, as it drops released grants.
        Uri nextMedia = pick(context, folder.createFile("video/mp4", "next.mp4"));
        Uri nextChat = pick(context, folder.createFile("application/json", "next.json"));
        long added = persisted.addLocalTwitchVod(nextMedia, "mp4", 5, nextChat, vod);
        assertEquals(0, persisted.importDownloads(new JSONArray(), Map.of(), new JSONArray().put(added)).getJSONArray("removedIds").length());
        assertEquals(1, persisted.list().length());
        assertEquals(Set.of(nextMedia, nextChat), persistedUris(context, folder));
        persisted.clear(new JSONArray().put(added));
        assertTrue(folder.findFile("stream.mp4").exists() && folder.findFile("other.json").exists());
    }

    @Test public void importedDownloadsUseTheFilesOfAFolderAndCanBeDownloadedAgain() throws Exception {
        DocumentFile folder = DocumentFile.fromTreeUri(context, Uri.parse(folderUri));
        DocumentFile audio = folder.createDirectory("Audio");
        try (OutputStream output = context.getContentResolver().openOutputStream(audio.createFile("audio/mp4", "Song.m4a").getUri())) { output.write(new byte[5]); }
        folder.createFile("video/mp4", "Unrelated.mp4");
        Map<String, ImportedFile> files = ImportedFile.find(context.getContentResolver(), Uri.parse(folderUri), Set.of("Song.m4a"));
        assertEquals(Set.of("Audio/Song.m4a"), files.keySet());

        YtDlpDownloads downloads = new YtDlpDownloads(context, state, () -> {});
        JSONObject song = new JSONObject().put("videoId", "aaaaaaaaaaa").put("externalUrl", "").put("title", "A song").put("author", "Example")
            .put("mode", "audio").put("duration", 61).put("completedAt", 1700000000000L).put("files", new JSONArray().put("Audio/Song.m4a"));
        JSONObject saved = new JSONObject().put("videoId", "").put("externalUrl", "http://example.org/video.mp4").put("title", "Saved")
            .put("mode", "video").put("completedAt", JSONObject.NULL).put("files", new JSONArray().put("Not in the folder.mp4"));
        assertFalse(keepsFolder());
        JSONArray ids = downloads.importDownloads(new JSONArray().put(song).put(saved), files, new JSONArray()).getJSONArray("ids");
        assertTrue(keepsFolder());

        JSONArray list = new YtDlpDownloads(context, state, () -> {}).list();
        JSONObject found = list.getJSONObject(0);
        assertEquals("completed", found.getString("status"));
        assertEquals("available", found.getString("availability"));
        assertEquals(5, found.getInt("sizeBytes"));
        assertEquals("m4a", found.getJSONArray("files").getJSONObject(0).getString("extension"));
        assertEquals("cancelled", list.getJSONObject(1).getString("status"));
        assertEquals(0, downloads.remove(new JSONArray().put(ids.getLong(0))).length());

        allowSaving(state, false);
        assertThrows(IllegalStateException.class, () -> downloads.importDownloads(new JSONArray().put(song), files, new JSONArray().put(ids.getLong(0))));
        allowSaving(state, true);
        assertEquals("A failed import changes nothing", 2, downloads.list().length());
        JSONObject replaced = downloads.importDownloads(new JSONArray().put(song), files, new JSONArray().put(ids.getLong(0)));
        assertEquals(ids.getLong(0), replaced.getJSONArray("removedIds").getLong(0));
        assertEquals(2, downloads.list().length());
        assertTrue(keepsFolder());

        // Downloaded by the app, its files are the app's to delete
        JSONObject config = new JSONObject().put("enabled", true).put("folder", folderUri);
        JSONArray args = new JSONArray(asList("--output", "%(id)s.%(ext)s", "http://example.org/video.mp4"));
        downloads.add(list.getJSONObject(1).getJSONObject("retryPayload"), args, config, ids.getLong(1));
        assertFalse(downloads.list(new JSONArray().put(ids.getLong(1))).getJSONObject(0).has("imported"));

        downloads.clear(replaced.getJSONArray("ids"));
        assertFalse("The app gives up its access to a folder that no download uses", keepsFolder());
    }

    private boolean keepsFolder() {
        return context.getContentResolver().getPersistedUriPermissions().stream().anyMatch(permission -> permission.getUri().equals(Uri.parse(folderUri)));
    }

    @Test public void automaticDownloadsWaitForChargingAndUnmeteredNetwork() throws Exception {
        boolean[] met = {false, false};
        List<String> wakes = new java.util.ArrayList<>();
        YtDlpDownloads queue = new YtDlpDownloads(context, state, () -> {});
        queue.conditions = new YtDlpDownloads.Conditions() {
            @Override public boolean unmetered() { return met[0]; }
            @Override public boolean metered() { return !met[0]; }
            @Override public boolean charging() { return met[1]; }
            @Override public void wakeWhen(boolean unmetered, boolean charging) { wakes.add(unmetered + "/" + charging); }
        };
        try {
            JSONObject config = new JSONObject().put("enabled", true).put("folder", folderUri).put("concurrency", 2)
                .put("automaticRequireUnmetered", true).put("automaticRequireCharging", true);
            JSONArray args = new JSONArray(asList("--output", "%(id)s.%(ext)s", "http://example.org/video.mp4"));
            long automatic = queue.add(new JSONObject().put("mode", "video").put("videoId", "aaaaaaaaaaa").put("automatic", true), args, config, -1).getLong("id");
            long manual = queue.add(new JSONObject().put("mode", "video").put("videoId", "bbbbbbbbbbb"), args, config, -1).getLong("id");
            assertEquals("Manual downloads ignore automatic download requirements", asList(manual), queue.claim());
            assertEquals("unmetered", queue.list().getJSONObject(0).getString("waitingFor"));
            assertFalse(queue.hasQueued());
            assertEquals(asList("true/false"), wakes);
            assertTrue(queue.claim().isEmpty());
            assertEquals("A pending wake-up is not scheduled again", 1, wakes.size());
            met[0] = true;
            assertTrue(queue.claim().isEmpty());
            assertEquals("charging", queue.list().getJSONObject(0).getString("waitingFor"));
            assertEquals("The next unmet requirement gets its own wake-up", asList("true/false", "false/true"), wakes);
            met[1] = true;
            assertTrue(queue.hasQueued());
            assertFalse(queue.list().getJSONObject(0).has("waitingFor"));
            assertFalse("Waiting state changes are saved", new YtDlpDownloads(context, state, () -> {}).list().getJSONObject(0).has("waitingFor"));
            assertEquals(asList(automatic), queue.claim());
        } finally { queue.cancelAll(); }
    }

    @Test public void downloadsStopOnMeteredNetworksAndContinueOnUnmeteredOnes() throws Exception {
        String[] network = {"metered"};
        YtDlpDownloads queue = new YtDlpDownloads(context, state, () -> {});
        queue.conditions = new YtDlpDownloads.Conditions() {
            @Override public boolean unmetered() { return network[0].equals("unmetered"); }
            @Override public boolean metered() { return network[0].equals("metered"); }
            @Override public boolean charging() { return false; }
            @Override public void wakeWhen(boolean unmetered, boolean charging) { }
        };
        Thread running = null;
        try (FixtureServer server = new FixtureServer(InstrumentationRegistry.getInstrumentation().getContext())) {
            JSONObject config = new JSONObject().put("enabled", true).put("folder", folderUri).put("concurrency", 1).put("requireUnmetered", true);
            JSONArray args = new JSONArray(asList("--output", "demo.%(ext)s", "--limit-rate", "20K", server.url()));
            JSONObject added = queue.add(new JSONObject().put("mode", "video").put("videoId", "___________"), args, config, -1);
            long id = added.getLong("id");
            assertEquals("unmetered", added.getString("waitingFor"));
            assertTrue(queue.claim().isEmpty());
            network[0] = "unmetered";
            assertEquals(asList(id), queue.claim());
            running = new Thread(() -> queue.run(id));
            running.start();
            long deadline = System.currentTimeMillis() + 60000;
            while (queue.list().getJSONObject(0).optDouble("percent") < 1 && running.isAlive() && System.currentTimeMillis() < deadline) Thread.sleep(50);
            assertTrue("Download failed: " + queue.list(), running.isAlive());
            network[0] = "none";
            queue.claim();
            assertEquals("A lost connection alone does not stop it", "downloading", queue.list().getJSONObject(0).getString("status"));
            network[0] = "metered";
            assertTrue(queue.claim().isEmpty());
            running.join(5000);
            assertFalse(running.isAlive());
            JSONObject waiting = queue.list().getJSONObject(0);
            assertEquals("queued", waiting.getString("status"));
            assertEquals("unmetered", waiting.getString("waitingFor"));
            network[0] = "unmetered";
            assertEquals(asList(id), queue.claim());
            queue.run(id);
            assertEquals("completed", queue.list().getJSONObject(0).getString("status"));
            assertTrue("It did not continue from the partial file", server.rangeRequests.get() > 0);
        } finally {
            queue.cancelAll();
            if (running != null) { running.interrupt(); running.join(5000); }
        }
    }

    @Test public void feedRefreshesKeepRemovedAndWatchedVideosOutOfTheQueue() throws Exception {
        String[] ids = {"aaaaaaaaaaa", "bbbbbbbbbbb", "eeeeeeeeeee", "ccccccccccc", "ddddddddddd"};
        JSONArray records = new JSONArray();
        for (int i = 0; i < 3; i++) {
            records.put(new JSONObject().put("id", i + 1).put("status", i == 0 ? "completed" : "failed").put("videoId", ids[i])
                .put("automatic", true).put("destinations", new JSONArray()).put("files", new JSONArray()));
        }
        // Failed after it saved a file, which the user can remove with the record
        records.getJSONObject(2).getJSONArray("destinations").put("content://org.opentubex.fixture/subtitles");
        JSONArray args = new JSONArray(asList("--output", "%(id)s.%(ext)s", "https://www.youtube.com/watch?v=___________"));
        JSONObject rule = new JSONObject().put("rule", new JSONObject().put("includeVideos", true).put("enabledAt", 1))
            .put("payload", new JSONObject().put("mode", "video").put("automatic", true)).put("args", args);
        YtDlpFiles.write(new File(state, "yt-dlp-downloads.json"), new JSONObject().put("counter", 3).put("records", records)
            .put("configuration", new JSONObject().put("enabled", true).put("folder", folderUri).put("rules", new JSONObject().put("channel", rule)))
            .toString().getBytes(StandardCharsets.UTF_8));
        JSONArray videos = new JSONArray();
        for (String id : ids) videos.put(new JSONObject().put("videoId", id).put("published", System.currentTimeMillis() / 1000));
        File suppressed = new File(context.getFilesDir(), "suppressed-notifications.json");
        byte[] previous = suppressed.exists() ? YtDlpFiles.readFile(suppressed) : null;
        try {
            // The last one was only started, so it still downloads
            UploadNotifications.suppress(context, null, 0, new JSONArray().put(ids[3]).put(ids[4]), new JSONArray().put(ids[3]));
            assertEquals(1, new YtDlpDownloads(context, state, () -> {}).remove(new JSONArray().put(1)).length());
            // The background refresh usually runs in a new process
            YtDlpDownloads restarted = new YtDlpDownloads(context, state, () -> {});
            restarted.discover("channel", "videos", new JSONObject().put("videos", videos));
            List<String> queued = new java.util.ArrayList<>();
            for (int i = 0; i < restarted.list().length(); i++) {
                JSONObject record = restarted.list().getJSONObject(i);
                queued.add(record.getLong("id") + " " + record.getString("videoId") + " " + record.getString("status"));
            }
            assertEquals("The failed download is tried again in its own record, unless that one has files",
                asList("2 bbbbbbbbbbb queued", "3 eeeeeeeeeee failed", "5 eeeeeeeeeee queued", "6 ddddddddddd queued"), queued);
        } finally {
            if (previous == null) suppressed.delete();
            else YtDlpFiles.write(suppressed, previous);
        }
    }

    @Test public void savedCookiesAreUsedOnlyWhenDownloadsOptInAndSurviveQueueRestart() throws Exception {
        File cookies = new File(context.getNoBackupFilesDir(), "yt-dlp-cookies.txt");
        try (FixtureServer server = new FixtureServer(InstrumentationRegistry.getInstrumentation().getContext())) {
            server.requireCookie = true;
            String fixtureCookie = server.host() + "\tFALSE\t/\tFALSE\t0\ttest_session\tfixture";
            YtDlpFiles.write(cookies, ("# Netscape HTTP Cookie File\n" + fixtureCookie + "\n").getBytes(StandardCharsets.UTF_8));
            JSONObject config = new JSONObject().put("enabled", true).put("folder", folderUri)
                .put("cookies", cookies.getAbsolutePath()).put("useCookies", false);
            JSONObject payload = new JSONObject().put("mode", "video").put("videoId", "___________");
            JSONArray args = new JSONArray(asList("--output", "%(id)s.%(ext)s", "--retries", "0", server.url()));
            YtDlpDownloads queue = new YtDlpDownloads(context, state, () -> {});
            long anonymous = queue.add(payload, args, config, -1).getLong("id");
            long authenticated = queue.add(payload, args, config.put("useCookies", true), -1).getLong("id");
            YtDlpDownloads restored = new YtDlpDownloads(context, state, () -> {});
            restored.claim();
            restored.run(anonymous);
            assertEquals("Later cookie opt-in must not change a pending anonymous download", "failed", restored.list().getJSONObject(0).getString("status"));
            restored.configure(config.put("useCookies", false).put("cookies", ""));
            restored.run(authenticated);
            JSONObject result = restored.list().getJSONObject(1);
            assertEquals(result.toString(), "completed", result.getString("status"));
            config.put("useCookies", true).put("cookies", new File(state, "unapproved-cookies.txt").getAbsolutePath());
            long invalidCookies = restored.add(payload, args, config, -1).getLong("id");
            restored.claim();
            restored.run(invalidCookies);
            JSONObject invalid = restored.list().getJSONObject(2);
            assertEquals("failed", invalid.getString("status"));
            assertTrue(invalid.getString("errorMessage").contains("Cookie file is unavailable"));
            config.put("cookies", cookies.getAbsolutePath());
            long missingCookies = restored.add(payload, args, config, -1).getLong("id");
            assertTrue(cookies.delete());
            restored.claim();
            restored.run(missingCookies);
            JSONObject missing = restored.list().getJSONObject(3);
            assertEquals("failed", missing.getString("status"));
            assertTrue(missing.getString("errorMessage").contains("Cookie file is unavailable"));
            JSONObject automaticRule = new JSONObject().put("rule", new JSONObject().put("includeVideos", true).put("enabledAt", 1))
                .put("payload", new JSONObject(payload.toString()).put("automatic", true)).put("args", args);
            restored.configure(config.put("rules", new JSONObject().put("channel", automaticRule)));
            restored.discover("channel", "videos", new JSONObject().put("videos", new JSONArray().put(new JSONObject()
                .put("videoId", "__________2").put("published", System.currentTimeMillis() / 1000))));
            JSONObject discovered = restored.list().getJSONObject(4);
            assertEquals("queued", discovered.getString("status"));
            restored.claim();
            restored.run(discovered.getLong("id"));
            JSONObject failedAutomatic = restored.list().getJSONObject(4);
            assertEquals("failed", failedAutomatic.getString("status"));
            assertTrue(failedAutomatic.getString("errorMessage").contains("Cookie file is unavailable"));
        } finally {
        }
    }

    @Test public void emptyHistoryStartsAnEmptyQueueButCorruptHistoryIsPreserved() throws Exception {
        File history = new File(state, "yt-dlp-downloads.json");
        assertTrue(history.createNewFile());
        assertEquals(0, new YtDlpDownloads(context, state, () -> {}).list().length());
        YtDlpFiles.write(history, "{".getBytes(StandardCharsets.UTF_8));
        assertThrows(IllegalStateException.class, () -> new YtDlpDownloads(context, state, () -> {}));
        assertArrayEquals("{".getBytes(StandardCharsets.UTF_8), YtDlpFiles.readFile(history));
    }

    private static Uri treeUri(String documentId) {
        return DocumentsContract.buildTreeDocumentUri(InstrumentationRegistry.getInstrumentation().getContext().getPackageName() + ".documents", documentId);
    }

    /** AtomicFile replaces the file on some Android versions and writes into it on others. */
    private static void allowSaving(File state, boolean allowed) {
        assertTrue(new File(state, "yt-dlp-downloads.json").setWritable(allowed));
        assertTrue(state.setWritable(allowed));
    }

    /** The address and access that the file picker gives the app for a file. */
    private static Uri pick(Context context, DocumentFile file) throws Exception {
        Uri uri = DocumentsContract.buildDocumentUri(file.getUri().getAuthority(), DocumentsContract.getDocumentId(file.getUri()));
        grant(context, uri);
        return uri;
    }

    /** The picked files in the folder that the app keeps its access to. */
    private static Set<Uri> persistedUris(Context context, DocumentFile folder) {
        String parent = DocumentsContract.buildDocumentUri(folder.getUri().getAuthority(), DocumentsContract.getDocumentId(folder.getUri())).toString();
        Set<Uri> uris = new HashSet<>();
        for (android.content.UriPermission permission : context.getContentResolver().getPersistedUriPermissions()) {
            if (permission.getUri().toString().startsWith(parent)) uris.add(permission.getUri());
        }
        return uris;
    }

    static void grant(Context context, Uri uri) throws Exception {
        context.sendBroadcast(new android.content.Intent().setComponent(new android.content.ComponentName(InstrumentationRegistry.getInstrumentation().getContext().getPackageName(), YtDlpTestDocumentsProvider.GrantReceiver.class.getName()))
            .addFlags(android.content.Intent.FLAG_INCLUDE_STOPPED_PACKAGES | android.content.Intent.FLAG_RECEIVER_FOREGROUND).putExtra("uri", uri.toString()).putExtra("targetPackage", context.getPackageName()));
        long deadline = System.currentTimeMillis() + 5000;
        while (context.checkCallingOrSelfUriPermission(uri, android.content.Intent.FLAG_GRANT_WRITE_URI_PERMISSION) != android.content.pm.PackageManager.PERMISSION_GRANTED && System.currentTimeMillis() < deadline) Thread.sleep(20);
        assertEquals("Test folder grant", android.content.pm.PackageManager.PERMISSION_GRANTED,
            context.checkCallingOrSelfUriPermission(uri, android.content.Intent.FLAG_GRANT_WRITE_URI_PERMISSION));
    }

    /** yt-dlp and the app's requests run through the proxy relay, which refuses loopback destinations. */
    static InetAddress interfaceAddress() throws SocketException {
        for (NetworkInterface network : java.util.Collections.list(NetworkInterface.getNetworkInterfaces())) {
            if (!network.isUp() || network.isLoopback()) continue;
            for (InetAddress address : java.util.Collections.list(network.getInetAddresses())) {
                if (address instanceof Inet4Address) return address;
            }
        }
        throw new SocketException("No non-loopback IPv4 address for the fixture server");
    }

    private static final class FixtureServer implements AutoCloseable {
        final ServerSocket server = new ServerSocket(0, 10, interfaceAddress());
        final AtomicInteger rangeRequests = new AtomicInteger();
        volatile boolean requireCookie;
        volatile boolean missingAvailable;
        final byte[] media;
        final Thread thread;
        FixtureServer(Context context) throws Exception {
            try (InputStream input = context.getAssets().open("demo.webm")) { media = YtDlpFiles.read(input, 1024 * 1024); }
            thread = new Thread(() -> {
                while (!server.isClosed()) {
                    try (Socket client = server.accept()) {
                        client.setSoTimeout(5000);
                        BufferedReader reader = new BufferedReader(new InputStreamReader(client.getInputStream(), StandardCharsets.US_ASCII));
                        String request = reader.readLine(), header;
                        int offset = 0;
                        boolean cookie = false;
                        while ((header = reader.readLine()) != null && !header.isEmpty()) {
                            if (header.toLowerCase().startsWith("cookie:") && header.contains("test_session=fixture")) cookie = true;
                            if (header.toLowerCase().startsWith("range: bytes=")) {
                                offset = Integer.parseInt(header.substring(13).split("-")[0]);
                                rangeRequests.incrementAndGet();
                            }
                        }
                        if (requireCookie && !cookie) {
                            client.getOutputStream().write("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                            continue;
                        }
                        if (request != null && request.contains("/missing.webm") && !missingAvailable) {
                            client.getOutputStream().write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                            continue;
                        }
                        String headers = "HTTP/1.1 " + (offset > 0 ? "206 Partial Content" : "200 OK") + "\r\nContent-Type: video/webm\r\nContent-Length: " + (media.length - offset) + "\r\nAccept-Ranges: bytes\r\nConnection: close\r\n";
                        if (offset > 0) headers += "Content-Range: bytes " + offset + "-" + (media.length - 1) + "/" + media.length + "\r\n";
                        java.util.regex.Matcher setCookie = java.util.regex.Pattern.compile("[?&]cookie=(\\w+)").matcher(request == null ? "" : request);
                        if (setCookie.find()) headers += "Set-Cookie: " + setCookie.group(1) + "=rotated; Path=/; Max-Age=86400\r\n";
                        client.getOutputStream().write((headers + "\r\n").getBytes(StandardCharsets.US_ASCII));
                        if (request != null && !request.startsWith("HEAD ")) client.getOutputStream().write(media, offset, media.length - offset);
                    } catch (IOException ignored) { }
                }
            });
            thread.start();
        }
        String host() { return server.getInetAddress().getHostAddress(); }
        String url() { return "http://" + host() + ":" + server.getLocalPort() + "/demo.webm"; }
        @Override public void close() throws Exception { server.close(); thread.join(5000); }
    }
}
