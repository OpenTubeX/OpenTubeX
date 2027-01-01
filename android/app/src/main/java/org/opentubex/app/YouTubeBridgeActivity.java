package org.opentubex.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.LauncherApps;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Process;
import android.os.UserHandle;
import android.provider.Settings;
import android.util.Log;

import androidx.core.content.FileProvider;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;

/**
 * Replaces the YouTube app with the bridge app from android/youtube-bridge, or uninstalls that.
 * The Google TV home screen opens videos only in the package of the YouTube app, which the bridge
 * takes over. This activity shows nothing itself, only Android's dialogs in which the user decides.
 */
public final class YouTubeBridgeActivity extends Activity {
    private static final String YOUTUBE_PACKAGE = "com.google.android.youtube.tv";
    private static final ComponentName BRIDGE = new ComponentName(YOUTUBE_PACKAGE, "org.opentubex.bridge.BridgeActivity");
    private static final String APK = "youtube-bridge.apk";
    private static final String EXTRA_ENABLED = "enabled";
    private static final int UNINSTALL = 1;
    private static final int INSTALL = 2;
    private static final int PERMISSION = 3;

    static boolean isInstalled(Context context) {
        try {
            context.getPackageManager().getActivityInfo(BRIDGE, 0);
            return true;
        } catch (PackageManager.NameNotFoundException error) {
            return false;
        }
    }

    /**
     * Nothing can take the place of a YouTube app that stays on the device: one that is part of the
     * system, or one in another profile, which uninstalling it in this profile leaves there.
     */
    static boolean isAvailable(Context context) {
        ApplicationInfo youTube = findYouTubePackage(context);
        if (youTube != null && (youTube.flags & ApplicationInfo.FLAG_SYSTEM) != 0) return false;
        LauncherApps launcherApps = context.getSystemService(LauncherApps.class);
        for (UserHandle profile : launcherApps.getProfiles()) {
            if (!profile.equals(Process.myUserHandle()) && hasYouTube(launcherApps, profile)) return false;
        }
        return true;
    }

    private static boolean hasYouTube(LauncherApps launcherApps, UserHandle profile) {
        try {
            return launcherApps.getApplicationInfo(YOUTUBE_PACKAGE, 0, profile) != null
                && !launcherApps.isActivityEnabled(BRIDGE, profile);
        } catch (PackageManager.NameNotFoundException error) {
            return false;
        }
    }

    static void change(Activity activity, boolean enabled) {
        activity.startActivity(new Intent(activity, YouTubeBridgeActivity.class).putExtra(EXTRA_ENABLED, enabled));
    }

    private static ApplicationInfo findYouTubePackage(Context context) {
        try {
            return context.getPackageManager().getApplicationInfo(YOUTUBE_PACKAGE, 0);
        } catch (PackageManager.NameNotFoundException error) {
            return null;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Recreated under a dialog, whose result still arrives
        if (savedInstanceState != null) return;
        boolean enabled = getIntent().getBooleanExtra(EXTRA_ENABLED, false);
        // Copied and permitted first, so that a failure or refusal leaves the YouTube app installed
        if (enabled == isInstalled(this) || (enabled && !copyApk())) finish();
        else if (enabled && !getPackageManager().canRequestPackageInstalls()) requestPermission();
        else uninstallOrInstall();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        boolean enabled = getIntent().getBooleanExtra(EXTRA_ENABLED, false);
        if (requestCode == PERMISSION && getPackageManager().canRequestPackageInstalls()) uninstallOrInstall();
        else if (requestCode == UNINSTALL && enabled && findYouTubePackage(this) == null) install();
        else finish();
    }

    private void requestPermission() {
        try {
            startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())), PERMISSION);
        } catch (ActivityNotFoundException error) {
            // Some TV boxes lack the screen. Android asks while confirming the installation instead.
            uninstallOrInstall();
        }
    }

    private void uninstallOrInstall() {
        if (findYouTubePackage(this) == null) install();
        else show(new Intent(Intent.ACTION_UNINSTALL_PACKAGE, Uri.parse("package:" + YOUTUBE_PACKAGE)), UNINSTALL);
    }

    private File apk() {
        return new File(getCacheDir(), APK);
    }

    /** Android's installer can't read the app's assets. */
    private boolean copyApk() {
        try (InputStream input = getAssets().open(APK)) {
            Files.copy(input, apk().toPath(), StandardCopyOption.REPLACE_EXISTING);
            return true;
        } catch (IOException error) {
            Log.w("YouTubeBridge", "Could not copy the bridge app", error);
            return false;
        }
    }

    private void install() {
        show(new Intent(Intent.ACTION_INSTALL_PACKAGE, FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", apk()))
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), INSTALL);
    }

    private void show(Intent dialog, int request) {
        try {
            startActivityForResult(dialog.putExtra(Intent.EXTRA_RETURN_RESULT, true), request);
        } catch (ActivityNotFoundException | SecurityException error) {
            Log.w("YouTubeBridge", "Could not open " + dialog.getAction(), error);
            finish();
        }
    }
}
