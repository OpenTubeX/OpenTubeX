package org.opentubex.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Log;

/** Android's battery optimization, which phone makers extend to stop apps that play with the screen off. */
final class BatteryOptimization {
    private BatteryOptimization() {}

    static boolean isExempt(Context context) {
        return context.getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(context.getPackageName());
    }

    /** Asks for the exemption. Only the user can end it, in the list of all apps. */
    @SuppressLint("BatteryLife") // The app is not on Google Play, which restricts this request.
    static void change(Activity activity, boolean exempt) {
        Intent list = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
        Intent request = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + activity.getPackageName()));
        if (!exempt || !open(activity, request)) open(activity, list);
    }

    private static boolean open(Activity activity, Intent intent) {
        try {
            activity.startActivity(intent);
            return true;
        } catch (ActivityNotFoundException | SecurityException error) {
            Log.w("BatteryOptimization", "Could not open " + intent.getAction(), error);
            return false;
        }
    }
}
