package org.opentubex.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.webkit.WebView;

import androidx.appcompat.app.AlertDialog;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Custom ROMs and TV boxes often ship a WebView that the Play Store does not
 * update. The renderer is built for Chromium MIN_WEBVIEW_VERSION
 * (_scripts/rspack/minimizers.js): older ones break its layout and colors, and
 * the oldest cannot run it at all, so the app never leaves its startup splash.
 * The warning is native so that it appears either way. It returns on each
 * launch until the renderer reports that it started on this WebView version.
 */
final class OutdatedWebView {
    private static final String PREFERENCES = "outdated-webview";
    // A later renderer may need a newer WebView, so it reports again.
    private static final String STARTED_VERSION = "startedVersion-" + BuildConfig.MIN_WEBVIEW_VERSION;
    private static final Pattern CHROME_VERSION = Pattern.compile("\\bChrome/(\\d+)\\.");

    private OutdatedWebView() {}

    /** The Chromium major version in a WebView user agent, or 0 when it has none. */
    static int chromeVersion(String userAgent) {
        Matcher match = userAgent == null ? null : CHROME_VERSION.matcher(userAgent);
        return match != null && match.find() ? Integer.parseInt(match.group(1)) : 0;
    }

    /** Matches the renderer's own check, which reads the same user agent. */
    static boolean isOutdated(int version) {
        return version > 0 && version < BuildConfig.MIN_WEBVIEW_VERSION;
    }

    private static int currentVersion(WebView webView) {
        return chromeVersion(webView.getSettings().getUserAgentString());
    }

    static void warnIfNeeded(Activity activity, WebView webView) {
        warnIfNeeded(activity, currentVersion(webView));
    }

    /** The version of the installed WebView, for interfaces that show before one is created. */
    static int installedVersion() {
        PackageInfo webView = WebView.getCurrentWebViewPackage();
        return webView == null || webView.versionName == null ? 0 : chromeVersion("Chrome/" + webView.versionName);
    }

    static void warnIfNeeded(Activity activity, int version) {
        if (!isOutdated(version)) return;
        int started = activity.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).getInt(STARTED_VERSION, 0);
        if (started == version) return;
        AlertDialog.Builder dialog = new AlertDialog.Builder(activity)
            .setMessage(activity.getString(R.string.outdated_webview_message,
                String.valueOf(version), String.valueOf(BuildConfig.MIN_WEBVIEW_VERSION)))
            .setNegativeButton(R.string.outdated_webview_dismiss, null);
        Intent store = storeIntent();
        if (store != null && store.resolveActivity(activity.getPackageManager()) != null) {
            dialog.setPositiveButton(R.string.outdated_webview_update, (shown, which) -> {
                try {
                    activity.startActivity(store);
                } catch (ActivityNotFoundException error) {
                    android.util.Log.w("OutdatedWebView", "No app store can update the WebView", error);
                }
            });
        }
        AlertDialog shown = dialog.show();
        // A remote's first press would otherwise only focus Dismiss.
        android.widget.Button update = shown.getButton(AlertDialog.BUTTON_POSITIVE);
        if (update != null) update.requestFocus();
    }

    private static Intent storeIntent() {
        PackageInfo webView = WebView.getCurrentWebViewPackage();
        if (webView == null) return null;
        return new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + webView.packageName))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    /** The renderer calls this once it has started, which later launches on this version need not warn about. */
    static void markStarted(Context context, WebView webView) {
        context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).edit()
            .putInt(STARTED_VERSION, currentVersion(webView))
            .apply();
    }
}
