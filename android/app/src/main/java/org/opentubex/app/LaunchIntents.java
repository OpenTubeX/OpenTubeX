package org.opentubex.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.provider.Settings;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/**
 * Remembers the intent that created the app's task. Android keeps that intent
 * for the task and passes it again whenever it recreates the activity, also
 * after an update replaced the app while it was in the foreground.
 */
final class LaunchIntents {
    private static final String PREFERENCES = "launch-intents";

    private LaunchIntents() {}

    /** Records the intent that created the activity, and tells whether it created it before. */
    static boolean record(Activity activity, Intent intent) {
        var preferences = activity.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
        String key = key(activity, intent);
        if (key.equals(preferences.getString("launch", null))) return true;
        preferences.edit().putString("launch", key).apply();
        return false;
    }

    /**
     * A hash of the boot, the task, and what the intent opens: its action,
     * link and target, and the text that shares carry. Android can reuse task
     * IDs after a restart, and links can carry sign-in codes, which must not
     * be stored.
     */
    private static String key(Activity activity, Intent intent) {
        Intent target = intent.cloneFilter();
        try {
            target.putExtra(Intent.EXTRA_TEXT, intent.getStringExtra(Intent.EXTRA_TEXT));
        } catch (RuntimeException error) {
            // Extras from another app that cannot be read
        }
        int boot = Settings.Global.getInt(activity.getContentResolver(), Settings.Global.BOOT_COUNT, 0);
        String value = boot + " " + activity.getTaskId() + " " + target.toUri(Intent.URI_INTENT_SCHEME);
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            return Base64.encodeToString(digest, Base64.NO_WRAP);
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }
}
