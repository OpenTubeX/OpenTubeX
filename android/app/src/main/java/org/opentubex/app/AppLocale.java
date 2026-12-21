package org.opentubex.app;

import android.app.LocaleManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.content.res.Resources;
import android.os.Build;
import android.os.Handler;
import android.os.LocaleList;
import android.os.Looper;

import androidx.appcompat.app.AppCompatDelegate;
import androidx.core.os.LocaleListCompat;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Applies the language chosen in the app's settings to native strings, such as
 * widgets, the app lock screen, notification channels and dialogs.
 *
 * Android 13 and later keep it as the app's per-app language, which applies to
 * every context of the process. Earlier versions only localize AppCompat
 * activities, so this class also stores the language, and code outside them
 * reads its strings through {@link #localize}.
 */
final class AppLocale {
    private static final String PREFERENCES = "app_locale";
    private static final String LOCALE_KEY = "locale";
    private static final String SHOWN_KEY = "shown";
    /** The stored language on Android 12 and earlier, empty to follow the device. */
    private static volatile String storedTags;
    /** The language native strings were last refreshed or queued in, also by earlier processes. */
    private static String shownTags;
    /** Counts queued refreshes; only the latest saves the shown language. */
    private static volatile int queuedRefreshes;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    /** Runs one refresh at a time, so an older one cannot redraw last. */
    private static final ExecutorService REFRESH =
        Executors.newSingleThreadExecutor(runnable -> new Thread(runnable, "otx-app-locale"));

    private AppLocale() {}

    /** The device's language list, which the app's own language does not change. */
    static LocaleList systemLocales(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return context.getSystemService(LocaleManager.class).getSystemLocales();
        }
        return Resources.getSystem().getConfiguration().getLocales();
    }

    /**
     * A context whose strings are in the app's language. Services, receivers and
     * widgets use it on Android 12 and earlier, where Android shows their
     * strings in the device's language.
     */
    static Context localize(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) return context;
        String tags = storedTags(context);
        if (tags.isEmpty()) return context;
        LocaleList locales = LocaleList.forLanguageTags(tags);
        Configuration configuration = context.getResources().getConfiguration();
        if (configuration.getLocales().equals(locales)) return context;
        Configuration localized = new Configuration(configuration);
        localized.setLocales(locales);
        return context.createConfigurationContext(localized);
    }

    /**
     * Sets the app's language, or follows the device's with an empty tag.
     * Call on the main thread.
     */
    static void set(Context context, String tag) {
        Context application = context.getApplicationContext();
        LocaleList locales = LocaleList.forLanguageTags(tag);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            // Android stores it and reports the change through onConfigurationChanged.
            LocaleManager manager = application.getSystemService(LocaleManager.class);
            if (!manager.getApplicationLocales().equals(locales)) manager.setApplicationLocales(locales);
            return;
        }
        storedTags = locales.toLanguageTags();
        preferences(application).edit().putString(LOCALE_KEY, storedTags).apply();
        // Localizes AppCompat activities, including MainActivity.
        AppCompatDelegate.setApplicationLocales(LocaleListCompat.wrap(locales));
        refreshIfChanged(application);
    }

    /**
     * Restores the stored language for AppCompat activities on Android 12 and
     * earlier, where Android does not keep it. Call from Application.onCreate.
     */
    static void restore(Context application) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            String tags = storedTags(application);
            if (!tags.isEmpty()) AppCompatDelegate.setApplicationLocales(LocaleListCompat.forLanguageTags(tags));
        }
        // The device's language can change while no process runs, and widgets
        // keep the texts they were drawn with.
        shownTags = preferences(application).getString(SHOWN_KEY, null);
        refreshIfChanged(application);
    }

    /**
     * Refreshes native strings that Android keeps, such as notification
     * channel names and widgets, when the language changed.
     * Call from Application.onConfigurationChanged.
     */
    static void refreshIfChanged(Context application) {
        String tags = shownTags(application);
        if (tags.equals(shownTags)) return;
        shownTags = tags;
        // Running services keep their notifications until they rebuild them.
        // Posted so they read resources that the configuration change updated.
        MAIN.post(() -> {
            AndroidMediaSessionService.onLocaleChanged();
            CastService.onLocaleChanged();
            DlnaCastService.onLocaleChanged();
        });
        int refresh = ++queuedRefreshes;
        REFRESH.execute(() -> {
            // The language may have changed again since this refresh was queued.
            String current = shownTags(application);
            // Cleared before anything is redrawn and saved only once everything
            // was drawn in one language, so a process that stops in between
            // redraws on its next start. A change during the redraw queued a
            // later refresh, which saves it instead.
            preferences(application).edit().remove(SHOWN_KEY).commit();
            OpenTubeXNotificationChannels.createAll(application);
            HomeWidgets.updateAll(application);
            if (refresh == queuedRefreshes && current.equals(shownTags(application))) {
                preferences(application).edit().putString(SHOWN_KEY, current).commit();
            }
        });
    }

    private static String shownTags(Context application) {
        return localize(application).getResources().getConfiguration().getLocales().toLanguageTags();
    }

    private static String storedTags(Context context) {
        String tags = storedTags;
        if (tags == null) {
            tags = preferences(context.getApplicationContext()).getString(LOCALE_KEY, "");
            storedTags = tags;
        }
        return tags;
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }
}
