package org.opentubex.app;

import static java.util.Arrays.asList;

import android.content.Context;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;
import java.io.*;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import static org.junit.Assert.*;

public class YtDlpRuntimeTest {
    @Test public void packagedRumbleTransportPreservesCookiesRedirectsAndHttpErrors() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File bootstrap = new File(context.getCacheDir(), "bootstrap-" + java.util.UUID.randomUUID() + ".py");
        try {
            try (InputStream input = context.getAssets().open("opentubex_rumble_http.py")) {
                YtDlpFiles.write(bootstrap, YtDlpFiles.read(input, 64 * 1024));
            }
            runSmokeScript(context, "yt-dlp-rumble-http-smoke.py", bootstrap.getPath(), "RUMBLE_HTTP_OK");
        } finally { bootstrap.delete(); }
    }

    /** Runs a Python script of the test APK with the packaged yt-dlp, the given argument, and a file for its process group. */
    private static void runSmokeScript(Context context, String asset, String argument, String marker) throws Exception {
        YtDlpRuntime.initialize(context);
        File fixture = new File(context.getCacheDir(), asset);
        File group = new File(context.getCacheDir(), "smoke-group-" + java.util.UUID.randomUUID());
        try {
            try (InputStream input = InstrumentationRegistry.getInstrumentation().getContext().getAssets().open(asset)) {
                YtDlpFiles.write(fixture, YtDlpFiles.read(input, 64 * 1024));
            }
            File installation = new File(context.getNoBackupFilesDir(), "youtubedl-android");
            File entryPoint = YtDlpCodeCache.prepare(new File(installation, "yt-dlp/yt-dlp"), new File(installation, "yt-dlp-code"));
            var command = YtDlpRuntime.class.getDeclaredMethod("command", Context.class, List.class);
            command.setAccessible(true);
            ProcessBuilder builder = (ProcessBuilder) command.invoke(null, context, asList(
                context.getApplicationInfo().nativeLibraryDir + "/libpython.so", fixture.getPath(),
                entryPoint.getPath(), argument, group.getPath()));
            Process process = builder.redirectErrorStream(true).start();
            try {
                assertTrue(asset + " timed out", process.waitFor(30, java.util.concurrent.TimeUnit.SECONDS));
                String output = new String(YtDlpFiles.read(process.getInputStream(), 64 * 1024), java.nio.charset.StandardCharsets.UTF_8);
                assertEquals(output, 0, process.exitValue());
                assertTrue(output, output.contains(marker));
            } finally {
                // QuickJS is a child of Python; stopping only Python can leave the solver running.
                try {
                    if (group.isFile()) {
                        int pid = Integer.parseInt(new String(YtDlpFiles.readFile(group), java.nio.charset.StandardCharsets.US_ASCII));
                        try { android.system.Os.kill(-pid, android.system.OsConstants.SIGKILL); }
                        catch (android.system.ErrnoException ignored) { /* The session already exited. */ }
                    }
                } finally { process.destroy(); }
            }
        } finally { fixture.delete(); group.delete(); }
    }

    @Test public void bundledRuntimeReusesCompiledPythonBetweenOperations() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String version = YtDlpRuntime.extract(context, asList("--version"));
        File bytecode = new File(context.getNoBackupFilesDir(), "youtubedl-android/yt-dlp-code/yt_dlp/__pycache__");
        File[] compiled = bytecode.listFiles((directory, name) -> name.endsWith(".pyc"));
        assertNotNull("Repeated operations must reuse compiled Python rather than compile the archive again", compiled);
        assertTrue(compiled.length > 0);
        java.util.Map<File, Long> written = new java.util.HashMap<>();
        for (File file : compiled) written.put(file, file.lastModified());
        assertEquals(version, YtDlpRuntime.extract(context, asList("--version")));
        for (File file : compiled) assertEquals("Warm startup must reuse bytecode", written.get(file).longValue(), file.lastModified());
        File directory = new File(context.getNoBackupFilesDir(), "youtubedl-android/yt-dlp-code");
        YtDlpCodeCache.invalidate(directory);
        assertFalse(new File(directory, ".archive-version").exists());
        assertEquals(version, YtDlpRuntime.extract(context, asList("--version")));
        assertTrue(new File(directory, ".archive-version").isFile());
    }

    @Test public void packagedQuickJsRunsTheBundledEjsSolverWithoutNetwork() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        runSmokeScript(context, "yt-dlp-ejs-smoke.py", context.getApplicationInfo().nativeLibraryDir + "/libqjs.so", "EJS_QUICKJS_OK");
    }

    @Test public void bundledRuntimeDownloadsAndConvertsAudioWithoutNetwork() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        Context testContext = InstrumentationRegistry.getInstrumentation().getContext();
        File directory = new File(context.getCacheDir(), "yt-dlp-runtime-test");
        directory.mkdirs();
        File fixture = new File(directory, "demo.webm");
        try {
            try (InputStream input = testContext.getAssets().open("demo.webm")) {
                YtDlpFiles.write(fixture, YtDlpFiles.read(input, 1024 * 1024));
            }
            assertFalse(YtDlpRuntime.ffmpegVersion(context, "ffmpeg").isEmpty());
            assertFalse(YtDlpRuntime.ffmpegVersion(context, "ffprobe").isEmpty());
            assertTrue(YtDlpRuntime.extract(context, asList("--version")).matches("[0-9].*"));
            String metadata = YtDlpRuntime.extract(context, asList("--enable-file-urls", "--dump-single-json", fixture.toURI().toString()));
            assertTrue(metadata.contains("demo"));
            YtDlpRuntime.execute(context, asList("--enable-file-urls", "--extract-audio", "--audio-format", "mp3", "--output",
                new File(directory, "converted.%(ext)s").getAbsolutePath(), fixture.toURI().toString()), "runtime-test", null);
            assertTrue(new File(directory, "converted.mp3").length() > 0);
        } finally { YtDlpFiles.deleteTree(directory); }
    }

    @Test public void mp3CoverArtDoesNotRemuxTheAudioAgain() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File directory = new File(context.getCacheDir(), "yt-dlp-mp3-tags-" + java.util.UUID.randomUUID());
        directory.mkdirs();
        File fixture = new File(directory, "source.mp3");
        File cover = new File(directory, "cover.png");
        File info = new File(directory, "info.json");
        List<String> log = new java.util.concurrent.CopyOnWriteArrayList<>();
        try {
            try (InputStream input = InstrumentationRegistry.getInstrumentation().getContext().getAssets().open("demo-audio.mp3")) {
                YtDlpFiles.write(fixture, YtDlpFiles.read(input, 1024 * 1024));
            }
            byte[] picture = android.util.Base64.decode(
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQSTkBAAHQAUHAZ3dkAAAAAElFTkSuQmCC", android.util.Base64.DEFAULT);
            YtDlpFiles.write(cover, picture);
            JSONObject metadata = new JSONObject().put("id", "mp3-tags").put("title", "Cover art – Qualität")
                .put("uploader", "OpenTubeX").put("ext", "mp3").put("extractor", "generic")
                .put("url", fixture.toURI().toString()).put("webpage_url", "https://example.com/mp3-tags")
                .put("thumbnails", new JSONArray().put(new JSONObject().put("url", cover.toURI().toString())));
            YtDlpFiles.write(info, metadata.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
            for (boolean embedCover : new boolean[] { false, true }) {
                List<String> args = new java.util.ArrayList<>(asList("--enable-file-urls", "--load-info-json", info.getPath(),
                    "--extract-audio", "--audio-format", "mp3", "--embed-metadata", "--verbose", "--output",
                    new File(directory, (embedCover ? "covered" : "metadata") + ".%(ext)s").getPath()));
                if (embedCover) args.add("--embed-thumbnail");
                log.clear();
                YtDlpRuntime.execute(context, args, "mp3-tags-test", log::add);
                assertEquals("Cover art must not scan and remux every audio frame", 1,
                    log.stream().filter(line -> line.startsWith("[debug] ffmpeg command line:") && line.contains("/libffmpeg.so")).count());
            }
            File output = new File(directory, "covered.mp3");
            assertArrayEquals("Cover art must preserve the encoded audio frames",
                mp3Frames(new File(directory, "metadata.mp3")), mp3Frames(output));
            android.media.MediaMetadataRetriever media = new android.media.MediaMetadataRetriever();
            try {
                media.setDataSource(output.getPath());
                assertEquals("Cover art – Qualität", media.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_TITLE));
                assertEquals("OpenTubeX", media.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_ARTIST));
                assertArrayEquals(picture, media.getEmbeddedPicture());
                assertTrue(Long.parseLong(media.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_DURATION)) > 0);
            } finally { media.release(); }
        } finally { YtDlpFiles.deleteTree(directory); }
    }

    private static byte[] mp3Frames(File file) throws IOException {
        byte[] bytes = YtDlpFiles.readFile(file);
        int start = 0, end = bytes.length;
        if (bytes.length >= 10 && bytes[0] == 'I' && bytes[1] == 'D' && bytes[2] == '3') {
            start = 10 + ((bytes[6] & 127) << 21) + ((bytes[7] & 127) << 14) + ((bytes[8] & 127) << 7) + (bytes[9] & 127);
        }
        if (end >= 128 && bytes[end - 128] == 'T' && bytes[end - 127] == 'A' && bytes[end - 126] == 'G') end -= 128;
        return java.util.Arrays.copyOfRange(bytes, start, end);
    }

    @Test public void cancellationAlsoStopsPostprocessorChildren() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        Context testContext = InstrumentationRegistry.getInstrumentation().getContext();
        File directory = new File(context.getCacheDir(), "yt-dlp-cancel-test");
        directory.mkdirs();
        File fixture = new File(directory, "demo.webm");
        java.util.concurrent.atomic.AtomicReference<Throwable> failure = new java.util.concurrent.atomic.AtomicReference<>();
        try (InputStream input = testContext.getAssets().open("demo.webm")) {
            YtDlpFiles.write(fixture, YtDlpFiles.read(input, 1024 * 1024));
        }
        Thread download = new Thread(() -> {
            try {
                YtDlpRuntime.execute(context, asList("--enable-file-urls", "--output",
                    new File(directory, "copy.%(ext)s").getAbsolutePath(), "--extract-audio", "--audio-format", "mp3",
                    "--postprocessor-args", "ExtractAudio+ffmpeg_i:-re",
                    fixture.toURI().toString()), "download-987654321", null);
            } catch (Exception error) { failure.set(error); }
        });
        try {
            download.start();
            long deadline = System.currentTimeMillis() + 60000;
            int pid = 0;
            while (pid == 0 && download.isAlive() && System.currentTimeMillis() < deadline) {
                for (File process : new File("/proc").listFiles()) {
                    try {
                        if (android.system.Os.readlink(new File(process, "exe").getPath()).endsWith("/libffmpeg.so") &&
                            new String(YtDlpFiles.readFile(new File(process, "cmdline"))).contains(directory.getAbsolutePath())) {
                            pid = Integer.parseInt(process.getName());
                            break;
                        }
                    } catch (Exception ignored) { }
                }
                if (pid == 0) Thread.sleep(20);
            }
            assertTrue("Postprocessor did not start: " + failure.get(), pid > 0);
            YtDlpRuntime.cancel(987654321);
            download.join(5000);
            assertFalse("Cancellation left the download running", download.isAlive());
            boolean alive = true;
            deadline = System.currentTimeMillis() + 3000;
            while (alive && System.currentTimeMillis() < deadline) {
                try { android.system.Os.kill(pid, 0); Thread.sleep(50); }
                catch (android.system.ErrnoException gone) { alive = false; }
            }
            assertFalse("Cancellation left a postprocessor running", alive);
        } finally {
            YtDlpRuntime.cancel(987654321);
            download.interrupt();
            download.join(5000);
            YtDlpFiles.deleteTree(directory);
        }
    }
}
