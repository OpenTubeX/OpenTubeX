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
import java.util.Objects;
import java.util.UUID;
import java.util.function.BooleanSupplier;

/**
 * The actions that the system share menu's entries and the buttons of upload
 * notifications queue, such as saving a video to Favorites, until a renderer
 * ran them. They survive the process, so
 * the app runs those a hidden renderer could not finish once it opens.
 */
final class ShareActions {
    static final String FAVORITES = "favorites";
    static final String PLAYLIST = "playlist";
    static final String QUEUE = "queue";
    static final String DOWNLOAD = "download";
    /** Marks the video as watched, only from upload notifications */
    static final String WATCHED = "watched";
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
    private static final String SCOPE_KEY = "scope";
    private static final String NOTIFICATION_BUTTONS_KEY = "notificationButtons";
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

    static boolean add(Context context, String action, String text) {
        // The profile the app showed last; the app starts with the default one.
        return add(context, action, text, scope(context), null, false);
    }

    /**
     * Queues what a button of a notification does, in the profile and with the playlist the button
     * was made for. The user may not see its failure, as the open notification shade covers
     * toasts, so the app then tries it again.
     */
    static boolean addFromNotification(Context context, String action, String text, String scope, String playlistId) {
        return add(context, action, text, scope, playlistId, true);
    }

    private static synchronized boolean add(Context context, String action, String text, String scope, String playlistId, boolean fromNotification) {
        if (!(ALIASES.containsValue(action) || WATCHED.equals(action)) || text == null || text.isEmpty() || text.length() > MAXIMUM_TEXT_LENGTH) return false;
        JSONArray actions = read(context);
        String id = UUID.randomUUID().toString();
        try {
            actions.put(new JSONObject()
                .put("id", id)
                .put("action", action)
                .put("text", text)
                .put("fromNotification", fromNotification)
                .put("playlistId", playlistId == null ? JSONObject.NULL : playlistId)
                .put("scope", scope == null ? JSONObject.NULL : scope)
                .put("hiddenAttempts", 0));
        } catch (JSONException error) {
            return false;
        }
        if (write(context, actions)) return true;
        // A failed commit can still have reached memory or the disk. Take the
        // action back, as the caller hands the share to the app instead.
        remove(context, id);
        return false;
    }

    /**
     * The queued actions, without their bookkeeping. A hidden renderer runs
     * only those with `runsHidden`; the app runs the others once it opens.
     */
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
                    .put("text", action.optString("text"))
                    .put("fromNotification", action.optBoolean("fromNotification"))
                    .put("playlistId", action.isNull("playlistId") ? JSONObject.NULL : action.optString("playlistId"))
                    .put("scope", action.isNull("scope") ? JSONObject.NULL : action.optString("scope"))
                    .put("runsHidden", action.optInt("hiddenAttempts") <= MAXIMUM_HIDDEN_ATTEMPTS));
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
     * Counts a hidden renderer's attempt at every queued action. Those that
     * used up their attempts go past the limit, so the renderer skips them.
     * @return whether any of them is worth an attempt
     */
    static synchronized boolean beginHiddenAttempt(Context context) {
        JSONArray actions = read(context);
        boolean worthIt = false;
        for (int i = 0; i < actions.length(); i++) {
            JSONObject action = actions.optJSONObject(i);
            if (action == null) continue;
            int attempts = action.optInt("hiddenAttempts");
            if (attempts < MAXIMUM_HIDDEN_ATTEMPTS) worthIt = true;
            try {
                action.put("hiddenAttempts", Math.min(attempts, MAXIMUM_HIDDEN_ATTEMPTS) + 1);
            } catch (JSONException ignored) { }
        }
        // Also without one worth it, so a periodic renderer skips exhausted ones.
        if (actions.length() > 0) write(context, actions);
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
     * @param shownScopeOnly Waits only for the actions of the profile the app
     *     shows, as the app's renderer leaves the others for that profile.
     * @return whether the actions it waited for are done
     */
    static synchronized boolean awaitEmpty(Context context, boolean shownScopeOnly, long timeoutMillis, BooleanSupplier stopped) throws InterruptedException {
        long deadline = SystemClock.elapsedRealtime() + timeoutMillis;
        while (hasPending(context, shownScopeOnly) && !stopped.getAsBoolean()) {
            long remaining = deadline - SystemClock.elapsedRealtime();
            if (remaining <= 0) return false;
            // Wake up periodically to notice that WorkManager stopped the worker.
            ShareActions.class.wait(Math.min(remaining, 1000));
        }
        return !hasPending(context, shownScopeOnly);
    }

    private static boolean hasPending(Context context, boolean shownScopeOnly) {
        JSONArray actions = read(context);
        if (!shownScopeOnly) return actions.length() > 0;
        String scope = scope(context);
        for (int i = 0; i < actions.length(); i++) {
            JSONObject action = actions.optJSONObject(i);
            if (action != null && Objects.equals(scope, action.isNull("scope") ? null : action.optString("scope"))) return true;
        }
        return false;
    }

    /**
     * Remembers the data scope of the profile the app shows, which later
     * actions run in, or null for the shared data.
     */
    static synchronized void setScope(Context context, String scope) {
        SharedPreferences.Editor editor = preferences(context).edit();
        (scope == null || scope.isEmpty() ? editor.remove(SCOPE_KEY) : editor.putString(SCOPE_KEY, scope)).commit();
    }

    /** The data scope that later actions run in, or null for the shared data. */
    private static String scope(Context context) {
        return preferences(context).getString(SCOPE_KEY, null);
    }

    /** Remembers the buttons of upload notifications for the profile the app shows, see notificationButtons. */
    static void setNotificationButtons(Context context, JSONObject buttons, String scope) throws JSONException {
        String value = new JSONObject(buttons.toString()).putOpt("scope", scope == null || scope.isEmpty() ? null : scope).toString();
        preferences(context).edit().putString(NOTIFICATION_BUTTONS_KEY, value).apply();
    }

    /**
     * @return the translated `labels` by action, the `playlistId` that PLAYLIST saves to, and the
     *     data `scope` they act on, empty until the app has told them
     */
    static JSONObject notificationButtons(Context context) {
        try {
            return new JSONObject(preferences(context).getString(NOTIFICATION_BUTTONS_KEY, "{}"));
        } catch (JSONException error) {
            return new JSONObject();
        }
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

    /** @return whether it was saved */
    private static boolean write(Context context, JSONArray actions) {
        // Committed before the share menu's activity finishes, as Android can
        // end the process right after.
        return preferences(context).edit().putString(ACTIONS_KEY, actions.toString()).commit();
    }
}
