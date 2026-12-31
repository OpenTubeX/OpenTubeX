package org.opentubex.app;

import android.content.Context;
import android.content.res.Configuration;

/** The theme's primary color, for notifications that show while no interface runs. */
final class ThemeAccent {
    private static final String PREFERENCES = "theme-accent";

    private static String mode(boolean dark) {
        return dark ? "dark" : "light";
    }

    static int get(Context context) {
        boolean dark = (context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        return context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
            .getInt(mode(dark), context.getColor(R.color.theme_accent));
    }

    /** Themes that ignore the system's color scheme have the same color in both. */
    static void save(Context context, int light, int dark) {
        context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).edit()
            .putInt(mode(false), light).putInt(mode(true), dark).apply();
    }
}
