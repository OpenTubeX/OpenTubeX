package org.opentubex.app;

import org.junit.Test;
import static org.junit.Assert.*;

public class YouTubeSessionCookiesTest {
    @Test public void exportsSessionCookiesWithoutExposingOtherDomains() {
        assertEquals("# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tsession==\n.youtube.com\tTRUE\t/\tTRUE\t0\tPREF\tf6=400\n",
            YouTubeSessionCookies.serialize("SID=session==; PREF=f6=400"));
        assertThrows(IllegalArgumentException.class, () -> YouTubeSessionCookies.serialize(null));
        assertThrows(IllegalArgumentException.class, () -> YouTubeSessionCookies.serialize(""));
        assertThrows(IllegalArgumentException.class, () -> YouTubeSessionCookies.serialize("SID=value\n.evil.test\tTRUE"));
    }

    @Test public void permitsYouTubeAndGoogleLoginButRejectsUntrustedTopLevelNavigation() {
        assertTrue(YouTubeSessionCookies.isYouTube("https://youtube.com/"));
        assertTrue(YouTubeSessionCookies.isYouTube("https://www.youtube.com/"));
        assertTrue(YouTubeSessionCookies.canNavigate("https://accounts.google.com/ServiceLogin"));
        assertTrue(YouTubeSessionCookies.canNavigate("https://consent.google.com/"));
        // Google's redirects after the password
        for (String url : new String[] { "https://accounts.google.de/accounts/SetSID?ssdc=1", "https://accounts.google.co.uk/accounts/SetSID",
            "https://accounts.google.com.br/accounts/SetSID", "https://accounts.youtube.com/accounts/SetSID?sidt=a|b",
            "https://gds.google.com/web/landing", "https://myaccount.google.com/signinoptions" }) {
            assertTrue(url, YouTubeSessionCookies.canNavigate(url));
            assertEquals(url, url.contains("youtube.com"), YouTubeSessionCookies.isYouTube(url));
        }
        assertTrue(YouTubeSessionCookies.isYouTube("https://m.youtube.com/watch?v=example"));
        assertFalse(YouTubeSessionCookies.isYouTube("https://accounts.google.com/"));
        for (String url : new String[] { null, "about:blank", "javascript:alert(1)", "file:///data/data",
            "http://youtube.com", "https://youtube.com.evil.test", "https://youtube.com@evil.test",
            "https://accounts.google.evil.test", "https://accounts.google.de.evil.test", "https://sites.google.com",
            "https://evil.test?@youtube.com", "https://evil.test#.youtube.com", "https://evil.test\\@youtube.com",
            "https://evil.test@youtube.com", "https://youtube.com:8443" }) {
            assertFalse(String.valueOf(url), YouTubeSessionCookies.canNavigate(url));
        }
    }
}
