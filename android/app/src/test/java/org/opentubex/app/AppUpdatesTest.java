package org.opentubex.app;

import static org.junit.Assert.*;

import java.io.File;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.concurrent.atomic.AtomicBoolean;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okio.Buffer;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class AppUpdatesTest {
    private static final byte[] APK = "update".getBytes(StandardCharsets.UTF_8);
    @Rule public TemporaryFolder folder = new TemporaryFolder();

    private static String sha256(byte[] bytes) throws Exception {
        return AppUpdates.hex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }

    private static void download(MockWebServer server, String sha256, long size, File destination, AtomicBoolean canceled) throws Exception {
        AppUpdates.download(new URL(server.url("/update.apk").toString()), sha256, size, destination,
            connection -> {}, canceled::get, (downloaded, total) -> {});
    }

    @Test public void acceptsOnlyApksOfOpenTubeXReleasesAndItsFDroidRepository() {
        assertTrue(AppUpdates.isUpdateAsset("https://github.com/OpenTubeX/OpenTubeX/releases/download/v0.40.0-beta/org.opentubex.app-0.40.0-beta.apk"));
        assertFalse(AppUpdates.isUpdateAsset("https://github.com/OpenTubeX/OpenTubeX/releases/download/v0.40.0-beta/../../../other/repo.apk"));
        assertFalse(AppUpdates.isUpdateAsset("https://github.com/OpenTubeX/OpenTubeX/releases/download/v0.40.0-beta/opentubex.zip"));
        assertFalse(AppUpdates.isUpdateAsset("https://github.com/OpenTubeX/OpenTubeX.evil/releases/download/v1/a.apk"));
        assertFalse(AppUpdates.isUpdateAsset("http://github.com/OpenTubeX/OpenTubeX/releases/download/v1/a.apk"));
        assertTrue(AppUpdates.isUpdateAsset("https://fdroid.opentubex.org/repo/opentubex-0.40.0-android-arm64-v8a.apk"));
        assertFalse(AppUpdates.isUpdateAsset("https://fdroid.opentubex.org/repo/../index-v2.apk/x.apk"));
        assertFalse(AppUpdates.isUpdateAsset("https://fdroid.opentubex.org.evil/repo/a.apk"));
        assertFalse(AppUpdates.isUpdateAsset(null));
    }

    @Test public void readsGitHubAssetDigests() {
        String hex = "ab".repeat(32);
        assertEquals(hex, AppUpdates.sha256("sha256:" + hex.toUpperCase()));
        assertNull(AppUpdates.sha256("sha512:" + hex));
        assertNull(AppUpdates.sha256("sha256:" + hex.substring(2)));
        assertNull(AppUpdates.sha256((String) null));
    }

    @Test public void keepsDownloadsThatMatchTheDigest() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(new MockResponse().setBody(new Buffer().write(APK)));
            File destination = folder.newFile();
            download(server, sha256(APK), APK.length, destination, new AtomicBoolean());
            assertArrayEquals(APK, Files.readAllBytes(destination.toPath()));
        }
    }

    @Test public void deletesDownloadsThatDoNotMatchTheAsset() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(new MockResponse().setBody(new Buffer().write(APK)));
            server.enqueue(new MockResponse().setBody(new Buffer().write(APK)));
            server.enqueue(new MockResponse().setResponseCode(404));
            File destination = folder.newFile();
            assertThrows(AppUpdates.VerificationException.class,
                () -> download(server, "00".repeat(32), APK.length, destination, new AtomicBoolean()));
            assertFalse(destination.exists());
            // A larger download stops at the asset's size.
            assertThrows(AppUpdates.VerificationException.class,
                () -> download(server, sha256(APK), APK.length - 1, destination, new AtomicBoolean()));
            assertFalse(destination.exists());
            assertThrows(java.io.IOException.class,
                () -> download(server, sha256(APK), APK.length, destination, new AtomicBoolean()));
            assertFalse(destination.exists());
        }
    }

    @Test public void stopsCanceledDownloads() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(new MockResponse().setBody(new Buffer().write(APK)));
            File destination = folder.newFile();
            assertThrows(AppUpdates.CanceledException.class,
                () -> download(server, sha256(APK), APK.length, destination, new AtomicBoolean(true)));
            assertFalse(destination.exists());
        }
    }
}
