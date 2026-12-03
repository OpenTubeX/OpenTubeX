package org.opentubex.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.SystemClock;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.Map;
import java.util.UUID;
import java.util.function.BooleanSupplier;

/**
 * The actions that the system share menu's entries queue, such as saving a
 * video to Favorites, until a renderer ran them. They survive the process, so
 * the app runs those a hidden renderer could not finish once it opens.
 */
final class ShareActions {
    static final String FAVORITES = "favorites";
    static final String PLAYLIST = "playlist";
    static final String QUEUE = "queue";
    static final String DOWNLOAD = "download";
    // Each share menu entry is an alias of ShareActionActivity.
    static final Map<String, String> ALIASES = Map.of(
        ".ShareToFavoritesActivity", FAVORITES,
        ".ShareToWatchLaterActivity", PLAYLIST,
        ".ShareToPlaylistActivity", PLAYLIST,
        ".ShareToQueueActivity", QUEUE,
        ".ShareDownloadActivity", DOWNLOAD
    );
    // Hidden renderers that ended without running an action do not start again
    // for it, as it would likely fail again; the app runs it once it opens.
    static final int MAXIMUM_HIDDEN_ATTEMPTS = 2;
    private static final String PREFERENCES = "share-actions";
    private static final String ACTIONS_KEY = "actions";
    // Shared text longer than this is no link someone shared on purpose.
    private static final int MAXIMUM_TEXT_LENGTH = 16 * 1024;

    private ShareActions() {}

    /** @return the action of the share menu entry, or null for another component */
    static String actionOf(Context context, ComponentName component) {
        if (component == null || !component.getPackageName().equals(context.getPackageName())) return null;
        String name = component.getClassName();
        String prefix = BuildConfig.class.getPackage().getName();
        return name.startsWith(prefix) ? ALIASES.get(name.substring(prefix.length())) : null;
    }

    static synchronized boolean add(Context context, String action, String text) {
        if (!ALIASES.containsValue(action) || text == null || text.isEmpty() || text.length() > MAXIMUM_TEXT_LENGTH) return false;
        JSONArray actions = read(context);
        try {
            actions.put(new JSONObject()
                .put("id", UUID.randomUUID().toString())
                .put("action", action)
                .put("text", text)
                .put("hiddenAttempts", 0));
        } catch (JSONException error) {
            return false;
        }
        write(context, actions);
        return true;
    }

    /** The queued actions, without their bookkeeping. */
    static synchronized JSONArray list(Context context) {
        JSONArray actions = read(context);
        JSONArray result = new JSONArray();
        for (int i = 0; i < actions.length(); i++) {
            JSONObject action = actions.optJSONObject(i);
            if (action == null) continue;
            try {
                result.put(new JSONObject()
                    .put("id", action.optString("id"))
                    .put("action", action.optString("action"))
                    .put("text", action.optString("text")));
            } catch (JSONException ignored) { }
        }
        return result;
    }

    static synchronized boolean isEmpty(Context context) {
        return read(context).length() == 0;
    }

    static synchronized void remove(Context context, String id) {
        JSONArray actions = read(context);
        JSONArray kept = new JSONArray();
        for (int i = 0; i < actions.length(); i++) {
            JSONObject action = actions.optJSONObject(i);
            if (action != null && !id.equals(action.optString("id"))) kept.put(action);
        }
        if (kept.length() == actions.length()) return;
        write(context, kept);
        ShareActions.class.notifyAll();
    }

    /**
     * Counts a hidden renderer's attempt at every queued action.
     * @return whether any of them is worth an attempt
     */
    static synchronized boolean beginHiddenAttempt(Context context) {
        JSONArray actions = read(context);
        boolean worthIt = false;
        for (int i = 0; i < actions.length(); i++) {
            JSONObject action = actions.optJSONObject(i);
            if (action == null) continue;
            int attempts = action.optInt("hiddenAttempts");
            if (attempts >= MAXIMUM_HIDDEN_ATTEMPTS) continue;
            worthIt = true;
            try {
                action.put("hiddenAttempts", attempts + 1);
            } catch (JSONException ignored) { }
        }
        if (worthIt) write(context, actions);
        return worthIt;
    }

    /** Whether a hidden renderer should run again for actions queued after it began. */
    static synchronized boolean needsHiddenAttempt(Context context) {
        JSONArray actions = read(context);
        for (int i = 0; i < actions.length(); i++) {
            JSONObject action = actions.optJSONObject(i);
            if (action != null && action.optInt("hiddenAttempts") < MAXIMUM_HIDDEN_ATTEMPTS) return true;
        }
        return false;
    }

    /**
     * Waits until the queue is empty, the time ran out, or the worker was stopped.
     * @return whether the queue is empty
     */
    static synchronized boolean awaitEmpty(Context context, long timeoutMillis, BooleanSupplier stopped) throws InterruptedException {
        long deadline = SystemClock.elapsedRealtime() + timeoutMillis;
        while (!isEmpty(context) && !stopped.getAsBoolean()) {
            long remaining = deadline - SystemClock.elapsedRealtime();
            if (remaining <= 0) return false;
            // Wake up periodically to notice that WorkManager stopped the worker.
            ShareActions.class.wait(Math.min(remaining, 1000));
        }
        return isEmpty(context);
    }

    /**
     * Shows the playlist entry under the label of the chosen playlist, and the
     * download entry while downloads are on.
     */
    static void configure(Context context, boolean watchLater, boolean downloads) {
        setEnabled(context, ".ShareToWatchLaterActivity", watchLater);
        setEnabled(context, ".ShareToPlaylistActivity", !watchLater);
        // Lite builds disable it in the manifest, as they cannot download.
        if (BuildConfig.BUNDLES_YT_DLP) setEnabled(context, ".ShareDownloadActivity", downloads);
    }

    private static void setEnabled(Context context, String alias, boolean enabled) {
        ComponentName component = new ComponentName(context, BuildConfig.class.getPackage().getName() + alias);
        PackageManager packageManager = context.getPackageManager();
        int state = enabled ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED : PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
        if (packageManager.getComponentEnabledSetting(component) == state) return;
        packageManager.setComponentEnabledSetting(component, state, PackageManager.DONT_KILL_APP);
    }

    private static SharedPreferences preferences(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    private static JSONArray read(Context context) {
        try {
            return new JSONArray(preferences(context).getString(ACTIONS_KEY, "[]"));
        } catch (JSONException error) {
            return new JSONArray();
        }
    }

    private static void write(Context context, JSONArray actions) {
        // Committed before the share menu's activity finishes, as Android can
        // end the process right after.
        preferences(context).edit().putString(ACTIONS_KEY, actions.toString()).commit();
    }
}
