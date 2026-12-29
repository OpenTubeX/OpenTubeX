package org.opentubex.app;

import static org.junit.Assert.*;
import android.content.Context;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import okhttp3.HttpUrl;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class DlnaMediaServerTest {
    @Test public void reportsFailedMergeForCompleteSourceRecovery() throws Exception {
        verifyMergedRelay(true);
    }

    @Test public void mergesSeparateTracksWithoutPreparingACompleteFile() throws Exception {
        verifyMergedRelay(false);
    }

    private void verifyMergedRelay(boolean invalid) throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        byte[] video;
        byte[] audio;
        try (InputStream input = InstrumentationRegistry.getInstrumentation().getContext().getAssets().open("hls-1080.mp4")) {
            video = YtDlpFiles.read(input, 1024 * 1024);
        }
        try (InputStream input = InstrumentationRegistry.getInstrumentation().getContext().getAssets().open("post-live-audio.m4a.b64")) {
            audio = java.util.Base64.getMimeDecoder().decode(YtDlpFiles.read(input, 1024 * 1024));
        }
        ExecutorService clients = Executors.newCachedThreadPool();
        // The source relays fetch through the app proxy, which refuses loopback destinations.
        InetAddress local = DeviceTestHelper.wifiAddress();
        try (ServerSocket source = new ServerSocket(0, 8, local)) {
            Thread listener = new Thread(() -> {
                while (!source.isClosed()) {
                    try {
                        Socket incoming = source.accept();
                        clients.execute(() -> {
                            try (Socket socket = incoming) {
                                BufferedReader reader = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII));
                                String first = reader.readLine();
                                for (String line; (line = reader.readLine()) != null && !line.isEmpty();) {}
                                byte[] bytes = invalid ? new byte[]{0} : first.contains("/audio") ? audio : video;
                                socket.getOutputStream().write(("HTTP/1.1 200 OK\r\nContent-Length: " + bytes.length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                                if (!first.startsWith("HEAD")) socket.getOutputStream().write(bytes);
                            } catch (IOException ignored) {}
                        });
                    } catch (IOException ignored) {}
                }
            });
            listener.start();
            String base = "http://" + local.getHostAddress() + ":" + source.getLocalPort();
            HttpUrl videoUrl = HttpUrl.get(base + "/video");
            HttpUrl audioUrl = HttpUrl.get(base + "/audio");
            try (DlnaMediaServer relay = new DlnaMediaServer(context, videoUrl, audioUrl, "127.0.0.1", InetAddress.getByName("127.0.0.1"), 0, 600, null)) {
                HttpURLConnection range = (HttpURLConnection) new URL(relay.mediaUrl()).openConnection(Proxy.NO_PROXY);
                try {
                    range.setRequestProperty("Range", "bytes=100-");
                    assertEquals(416, range.getResponseCode());
                } finally { range.disconnect(); }
                HttpURLConnection request = (HttpURLConnection) new URL(relay.mediaUrl()).openConnection(Proxy.NO_PROXY);
                request.setConnectTimeout(5000);
                request.setReadTimeout(30000);
                File received = File.createTempFile("dlna-merged-", ".mp4", context.getCacheDir());
                try {
                    if (invalid) {
                        assertEquals(502, request.getResponseCode());
                        assertTrue("Failed merge is exposed for renderer recovery", relay.muxFailed);
                        return;
                    }
                    assertEquals(200, request.getResponseCode());
                    assertEquals("none", request.getHeaderField("Accept-Ranges"));
                    try (InputStream input = request.getInputStream(); OutputStream output = new FileOutputStream(received)) {
                        byte[] bytes = new byte[32 * 1024];
                        for (int count; (count = input.read(bytes)) != -1;) output.write(bytes, 0, count);
                    }
                    MediaExtractor extractor = new MediaExtractor();
                    try {
                        extractor.setDataSource(received.getAbsolutePath());
                        assertEquals(2, extractor.getTrackCount());
                        java.util.Set<String> types = new java.util.HashSet<>();
                        for (int track = 0; track < extractor.getTrackCount(); track++) types.add(extractor.getTrackFormat(track).getString(MediaFormat.KEY_MIME));
                        assertTrue(types.toString(), types.contains("video/avc"));
                        assertTrue(types.toString(), types.contains("audio/mp4a-latm"));
                    } finally { extractor.release(); }
                    MediaMetadataRetriever decoder = new MediaMetadataRetriever();
                    try {
                        decoder.setDataSource(received.getAbsolutePath());
                        assertNotNull("Merged video frame decodes", decoder.getFrameAtTime());
                        assertEquals("1080", decoder.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT));
                        // Renderers show the video's length from the header instead of the fragments streamed so far.
                        assertEquals("600000", decoder.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
                    } finally { decoder.release(); }
                } finally { request.disconnect(); received.delete(); }
            }
        } finally { clients.shutdownNow(); }
    }
}
