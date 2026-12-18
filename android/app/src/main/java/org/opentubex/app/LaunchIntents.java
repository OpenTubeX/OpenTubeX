package org.opentubex.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;

/**
 * Remembers the intent that created the app's task. Android keeps that intent
 * for the task and passes it again whenever it recreates the activity, also
 * after an update replaced the app while it was in the foreground.
 */
final class LaunchIntents {
    private static final String PREFERENCES = "launch-intents";

    private LaunchIntents() {}

    static boolean wasHandled(Activity activity, Intent intent) {
        var preferences = activity.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
        return preferences.getInt("taskId", -1) == activity.getTaskId() &&
            key(intent).equals(preferences.getString("intent", null));
    }

    static void markHandled(Activity activity, Intent intent) {
        activity.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).edit()
            .putInt("taskId", activity.getTaskId())
            .putString("intent", key(intent))
            .apply();
    }

    /**
     * What the intent opens: its action, link and target, and the text that
     * shares carry, as a URI without line breaks, which preferences do not
     * read back unchanged.
     */
    private static String key(Intent intent) {
        Intent key = intent.cloneFilter();
        try {
            key.putExtra(Intent.EXTRA_TEXT, intent.getStringExtra(Intent.EXTRA_TEXT));
        } catch (RuntimeException error) {
            // Extras from another app that cannot be read
        }
        return key.toUri(Intent.URI_INTENT_SCHEME);
    }
}
