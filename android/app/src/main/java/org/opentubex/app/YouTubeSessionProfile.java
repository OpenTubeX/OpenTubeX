package org.opentubex.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.CookieManager;
import android.webkit.WebStorage;
import android.webkit.WebView;
import androidx.webkit.Profile;
import androidx.webkit.ProfileStore;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

/**
 * Keeps the YouTube sign-in made for yt-dlp out of the cookie store that the
 * app's other WebViews share, like a private browser window that is closed
 * after the export. BotGuard runs on youtube.com in the shared store, where it
 * could read the sign-in, and browsing with the session again would rotate the
 * cookies that yt-dlp got.
 */
final class YouTubeSessionProfile {
    static final String NAME = "youtube-session";
    private static final String PREFERENCES = "youtube_session";
    private static final String LEGACY_SESSION_CLEARED = "legacy_session_cleared";
    private static final String[] SESSION_ORIGINS = {
        "https://www.youtube.com", "https://m.youtube.com", "https://accounts.google.com"
    };

    private YouTubeSessionProfile() {}

    static boolean isSupported() {
        return WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE);
    }

    /**
     * Gives a new WebView the session's cookie store, before anything else uses
     * the view.
     * @param fresh whether a new session starts, rather than the activity being recreated
     * @return the cookie store of the session
     */
    static CookieManager attach(WebView view, boolean fresh) {
        if (!isSupported()) {
            if (fresh) clearSharedStore();
            return CookieManager.getInstance();
        }
        ProfileStore store = ProfileStore.getInstance();
        // A session that ended in an earlier process, or whose activity was
        // killed. One from this process is still in use, so it gets emptied,
        // in case the last one's cleanup didn't finish.
        boolean deleted = fresh && delete(store);
        Profile profile = store.getOrCreateProfile(NAME);
        if (fresh && !deleted) empty(profile);
        WebViewCompat.setProfile(view, NAME);
        return profile.getCookieManager();
    }

    /**
     * Ends the session once its WebView is destroyed. WebView keeps a profile
     * in use until the app's process ends, so this empties it, and the next
     * session in a new process deletes it.
     */
    static void discard() {
        if (!isSupported()) {
            clearSharedStore();
            return;
        }
        ProfileStore store = ProfileStore.getInstance();
        if (delete(store)) return;
        Profile profile = store.getProfile(NAME);
        if (profile != null) empty(profile);
    }

    /**
     * Removes sign-ins left behind when the app starts: the one versions
     * before the separate profile left in the shared store, once, and a
     * session whose process ended before its browser closed.
     */
    static void clearStaleSessions(Context context) {
        if (isSupported()) delete(ProfileStore.getInstance());
        SharedPreferences preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
        if (preferences.getBoolean(LEGACY_SESSION_CLEARED, false)) return;
        // Only once the cookies are gone, so an app closed before then tries again
        clearSharedStore(() -> preferences.edit().putBoolean(LEGACY_SESSION_CLEARED, true).apply());
    }

    /** @return whether the session is gone */
    private static boolean delete(ProfileStore store) {
        try {
            store.deleteProfile(NAME);
            return true;
        } catch (IllegalStateException inUse) {
            // A profile that this process used, which a session in a new process deletes
            return false;
        }
    }

    private static void empty(Profile profile) {
        CookieManager cookies = profile.getCookieManager();
        cookies.removeAllCookies(null);
        cookies.flush();
        profile.getWebStorage().deleteAllData();
    }

    private static void clearSharedStore() {
        clearSharedStore(null);
    }

    /**
     * Older WebViews have one cookie store, whose cookies can't be removed by
     * site, so this also ends the Rumble browser check, which only costs
     * another check.
     */
    private static void clearSharedStore(Runnable cleared) {
        CookieManager cookies = CookieManager.getInstance();
        cookies.removeAllCookies(cleared == null ? null : removed -> {
            cookies.flush();
            cleared.run();
        });
        cookies.flush();
        WebStorage storage = WebStorage.getInstance();
        for (String origin : SESSION_ORIGINS) storage.deleteOrigin(origin);
    }
}
