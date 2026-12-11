package org.opentubex.app;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import java.net.URL;
import java.util.Map;
import static org.junit.Assert.*;

public class ExternalStreamRequestRegistryTest {
    @Test public void scopesTwitchVodCorsProxyToValidatedQualityPathsWithoutCookies() throws Exception {
        ExternalStreamRequestRegistry registry = new ExternalStreamRequestRegistry();
        String url = "https://cdn.cloudfront.net/archive-key/360p30/index-dvr.m3u8";
        registry.register(new JSONArray().put(new JSONObject().put("url", url).put("protocol", "m3u8_native")),
            "cdn.cloudfront.net\tFALSE\t/\tTRUE\t0\tsession\tsecret\n");
        String registration = registry.registerTwitchVod(new JSONArray().put(url));

        assertTrue(registry.headersFor(new URL(url)).isEmpty());
        assertTrue(registry.isTwitchVodPath(new URL(url)));
        assertTrue(registry.headersFor(new URL("https://cdn.cloudfront.net/archive-key/360p30/segment.ts")).isEmpty());
        assertTrue(registry.headersForRedirect(new URL(url),
            new URL("https://cdn.cloudfront.net/archive-key/360p30/redirected.ts")).isEmpty());
        assertTrue(registry.headersForRedirect(new URL(url),
            new URL("https://cdn.cloudfront.net/other-key/redirected.ts")).isEmpty());
        assertNull(registry.headersFor(new URL("https://cdn.cloudfront.net/archive-key/720p60/segment.ts")));
        assertNull(registry.headersFor(new URL("https://cdn.cloudfront.net/other-key/360p30/segment.ts")));

        registry.unregisterTwitchVod(registration);
        assertEquals("session=secret", registry.headersFor(new URL(url)).get("Cookie"));
        assertEquals("session=secret", registry.headersFor(new URL("https://cdn.cloudfront.net/archive-key/360p30/segment.ts")).get("Cookie"));
    }

    @Test public void sendsTwitchOriginOnlyToTwitchLivePlaylists() throws Exception {
        ExternalStreamRequestRegistry registry = new ExternalStreamRequestRegistry();
        assertEquals(Map.of("Origin", "https://www.twitch.tv"),
            registry.headersFor(new URL("https://euc13.playlist.ttvnw.net/v1/playlist/session-token.m3u8")));
        // Also on hosts whose playlists yt-dlp registered
        registry.register(new JSONArray().put(new JSONObject()
            .put("url", "https://euc13.playlist.ttvnw.net/v1/playlist/yt-dlp-session.m3u8").put("protocol", "m3u8_native")
            .put("http_headers", new JSONObject().put("User-Agent", "agent"))), "");
        assertEquals(Map.of("Origin", "https://www.twitch.tv", "User-Agent", "agent"),
            registry.headersFor(new URL("https://euc13.playlist.ttvnw.net/v1/playlist/session-token.m3u8")));
        for (String url : new String[]{
            "http://euc13.playlist.ttvnw.net/v1/playlist/session-token.m3u8",
            "https://euc13.playlist.ttvnw.net.example.com/v1/playlist/session-token.m3u8",
            "https://user@euc13.playlist.ttvnw.net/v1/playlist/session-token.m3u8",
            "https://euc13.playlist.ttvnw.net:8443/v1/playlist/session-token.m3u8",
            "https://euc13.playlist.ttvnw.net/v1/segment/session-token.ts",
            "https://usher.ttvnw.net/api/channel/hls/example.m3u8",
        }) {
            assertNull(url, registry.headersFor(new URL(url)));
        }
    }

    @Test public void rejectsUntrustedTwitchVodCdnUrls() {
        ExternalStreamRequestRegistry registry = new ExternalStreamRequestRegistry();
        for (String url : new String[] {
            "https://localhost/archive-key/360p30/index-dvr.m3u8",
            "http://cdn.cloudfront.net/archive-key/360p30/index-dvr.m3u8",
            "https://cdn.cloudfront.net.evil.test/archive-key/360p30/index-dvr.m3u8",
            "https://cdn.cloudfront.net/archive-key/360p30/other.m3u8"
        }) {
            assertThrows(IllegalArgumentException.class, () -> registry.registerTwitchVod(new JSONArray().put(url)));
        }
    }

    @Test public void rejectsTheWholeTwitchRegistrationBeforeAddingAnyPrefixes() throws Exception {
        ExternalStreamRequestRegistry registry = new ExternalStreamRequestRegistry();
        String valid = "https://cdn.cloudfront.net/archive-key/360p30/index-dvr.m3u8";
        assertThrows(IllegalArgumentException.class, () -> registry.registerTwitchVod(new JSONArray()
            .put(valid).put("https://localhost/archive-key/720p60/index-dvr.m3u8")));
        assertNull(registry.headersFor(new URL(valid)));
    }

    @Test public void keepsASharedTwitchPathUntilItsLastPlayerCloses() throws Exception {
        ExternalStreamRequestRegistry registry = new ExternalStreamRequestRegistry();
        String url = "https://cdn.cloudfront.net/archive-key/360p30/index-dvr.m3u8";
        String first = registry.registerTwitchVod(new JSONArray().put(url));
        String second = registry.registerTwitchVod(new JSONArray().put(url));
        registry.unregisterTwitchVod(first);
        assertTrue(registry.isTwitchVodPath(new URL(url)));
        registry.unregisterTwitchVod(second);
        assertFalse(registry.isTwitchVodPath(new URL(url)));
    }

    @Test public void ignoresHeaderAndCookieValuesThatOkHttpCannotSend() throws Exception {
        ExternalStreamRequestRegistry registry = new ExternalStreamRequestRegistry();
        registry.register(new JSONArray().put(new JSONObject()
            .put("url", "https://media.example/video.mp4")
            .put("protocol", "https")
            .put("http_headers", new JSONObject()
                .put("Referer", "https://example.com/\u00e9")
                .put("User-Agent", "safe-agent"))),
            "media.example\tFALSE\t/\tFALSE\t0\tbad\t\u00e9\n" +
            "media.example\tFALSE\t/\tFALSE\t0\tgood\ttoken\n");

        Map<String, String> headers = registry.headersFor(new URL("https://media.example/video.mp4"));
        assertNull(headers.get("Referer"));
        assertEquals("safe-agent", headers.get("User-Agent"));
        assertEquals("good=token", headers.get("Cookie"));
    }

    @Test public void forwardsHeadersAndCookiesOnlyToRegisteredMediaPaths() throws Exception {
        ExternalStreamRequestRegistry registry = new ExternalStreamRequestRegistry();
        JSONObject format = new JSONObject()
            .put("url", "https://media.example/foo/master.m3u8?token=1")
            .put("protocol", "m3u8_native")
            .put("http_headers", new JSONObject().put("Referer", "https://example.com/")
                .put("User-Agent", "test-agent").put("Authorization", "secret"));
        String cookies = "media.example\tFALSE\t/foo\tTRUE\t0\tsession\ttoken\n";
        registry.register(new JSONArray().put(format), cookies);

        Map<String, String> segment = registry.headersFor(new URL("https://media.example/foo/segment.ts"));
        assertEquals("https://example.com/", segment.get("Referer"));
        assertEquals("test-agent", segment.get("User-Agent"));
        assertEquals("session=token", segment.get("Cookie"));
        assertFalse(segment.containsKey("Authorization"));
        assertNull(registry.headersFor(new URL("https://media.example/foobar/segment.ts")));
        assertNull(registry.headersFor(new URL("https://other.example/foo/segment.ts")));
    }

    @Test public void matchesCookiePathAtSegmentBoundaryForDirectMedia() throws Exception {
        ExternalStreamRequestRegistry registry = new ExternalStreamRequestRegistry();
        registry.register(new JSONArray()
            .put(new JSONObject().put("url", "https://media.example/foo/video.mp4").put("protocol", "https"))
            .put(new JSONObject().put("url", "http://media.example/foo/video.mp4").put("protocol", "http")),
            "media.example\tFALSE\t/foo\tTRUE\t0\tsession\ttoken\n");
        assertEquals("session=token", registry.headersFor(new URL("https://media.example/foo/video.mp4")).get("Cookie"));
        assertNotNull(registry.headersFor(new URL("http://media.example/foo/video.mp4")));
        assertNull(registry.headersFor(new URL("http://media.example/foo/video.mp4")).get("Cookie"));
        assertNull(registry.headersFor(new URL("https://media.example/foobar/video.mp4")));
    }

    @Test public void hostOnlyCookiesDoNotReachSubdomains() throws Exception {
        ExternalStreamRequestRegistry registry = new ExternalStreamRequestRegistry();
        JSONArray formats = new JSONArray().put(new JSONObject()
            .put("url", "https://cdn.media.example/video.mp4").put("protocol", "https"));
        // Only streams without cookies, which stay in memory, have metadata a later session may reuse
        assertFalse(registry.register(formats, "media.example\tFALSE\t/\tFALSE\t0\tsession\thost-only\n"));
        assertNull(registry.headersFor(new URL("https://cdn.media.example/video.mp4")).get("Cookie"));

        assertTrue(registry.register(formats, ".media.example\tTRUE\t/\tFALSE\t0\tsession\tall-hosts\n"));
        assertEquals("session=all-hosts", registry.headersFor(new URL("https://cdn.media.example/video.mp4")).get("Cookie"));
        // Registering the headers of reused metadata keeps the cookies of the current session
        registry.registerHeaders(formats);
        assertEquals("session=all-hosts", registry.headersFor(new URL("https://cdn.media.example/video.mp4")).get("Cookie"));
    }

    @Test public void emptyExtractionClearsPreviouslyRegisteredCookies() throws Exception {
        ExternalStreamRequestRegistry registry = new ExternalStreamRequestRegistry();
        JSONArray formats = new JSONArray().put(new JSONObject()
            .put("url", "https://media.example/video.mp4").put("protocol", "https"));
        registry.register(formats, "media.example\tFALSE\t/\tFALSE\t0\tsession\told\n");
        assertEquals("session=old", registry.headersFor(new URL("https://media.example/video.mp4")).get("Cookie"));

        registry.register(formats, "# Netscape HTTP Cookie File\n");
        assertNull(registry.headersFor(new URL("https://media.example/video.mp4")).get("Cookie"));
    }

    @Test public void redirectsKeepCredentialsOnlyOnTheirRegisteredOriginAndCookiePath() throws Exception {
        ExternalStreamRequestRegistry registry = new ExternalStreamRequestRegistry();
        URL source = new URL("https://media.example/foo/video.mp4");
        registry.register(new JSONArray().put(new JSONObject()
            .put("url", source.toString()).put("protocol", "https")
            .put("http_headers", new JSONObject().put("Referer", "https://media.example/private?token=secret")
                .put("User-Agent", "test-agent"))),
            "media.example\tFALSE\t/foo\tTRUE\t0\tsession\ttoken\n");

        Map<String, String> samePath = registry.headersForRedirect(source, new URL("https://media.example/foo/redirected.mp4"));
        assertEquals("session=token", samePath.get("Cookie"));
        assertEquals("https://media.example/private?token=secret", samePath.get("Referer"));

        Map<String, String> otherPath = registry.headersForRedirect(source, new URL("https://media.example/bar/video.mp4"));
        assertNull(otherPath.get("Cookie"));
        assertEquals("test-agent", otherPath.get("User-Agent"));

        Map<String, String> otherHost = registry.headersForRedirect(source, new URL("https://cdn.example/video.mp4"));
        assertEquals("test-agent", otherHost.get("User-Agent"));
        assertNull(otherHost.get("Referer"));
        assertNull(otherHost.get("Cookie"));

        Map<String, String> downgrade = registry.headersForRedirect(source, new URL("http://media.example/foo/video.mp4"));
        assertEquals("test-agent", downgrade.get("User-Agent"));
        assertNull(downgrade.get("Referer"));
        assertNull(downgrade.get("Cookie"));
    }
}
