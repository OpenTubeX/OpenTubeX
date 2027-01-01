package org.opentubex.app

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Drawable
import android.net.Uri
import android.os.Process
import java.io.File
import java.io.IOException

/** Opens the classes of this package, which are shared with the WebView interface, to the settings pages. */
internal object SettingsSystem {
    private const val COOKIES_LIMIT = 2 * 1024 * 1024
    private const val COOKIES_FILE = "yt-dlp-cookies.txt"

    /** The icon in the launcher, by its value in src/appIconPresets.js. */
    fun appIcon(context: Context): String = AppIconPlugin.current(context)

    /** Every icon that the launcher can show, by the same values. Not for the main thread. */
    fun appIcons(context: Context): Map<String, Drawable> = AppIconPlugin.aliases(context).associate { it.name.substringAfterLast('.') to it.loadIcon(context.packageManager) }

    fun selectAppIcon(activity: Activity, name: String) {
        AppIconPlugin.select(activity, name)
        AppIconPlugin.updateTaskIcon(activity)
    }

    fun restart(activity: Activity) {
        activity.startActivity(
            Intent(activity, RestartActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
                .putExtra(RestartActivity.EXTRA_PROCESS_ID, Process.myPid()),
        )
    }

    class LockState(val isSupported: Boolean, val isEnabled: Boolean, val timeoutSeconds: Int)

    fun lockState(context: Context) = LockState(AppLock.isDeviceSecure(context), AppLock.isEnabled(context), AppLock.getTimeoutSeconds(context))

    fun setLock(activity: Activity, enabled: Boolean) {
        AppLock.setEnabled(activity, enabled)
        AppLock.applyRecentsPreview(activity)
    }

    fun setLockTimeout(context: Context, seconds: Int) = AppLock.setTimeoutSeconds(context, seconds)

    fun isBatteryExempt(context: Context): Boolean = BatteryOptimization.isExempt(context)

    fun changeBatteryExemption(activity: Activity, exempt: Boolean) = BatteryOptimization.change(activity, exempt)

    fun isYouTubeBridgeInstalled(context: Context): Boolean = YouTubeBridgeActivity.isInstalled(context)

    fun isYouTubeBridgeAvailable(context: Context): Boolean = YouTubeBridgeActivity.isAvailable(context)

    fun changeYouTubeBridge(activity: Activity, enabled: Boolean) = YouTubeBridgeActivity.change(activity, enabled)

    /** What vivo's own font weight setting adds to normal text. Compose follows Android's Bold Text itself. */
    fun fontWeightAdjustment(): Int = AndroidUiPlugin.vivoFontWeightAdjustment().coerceAtLeast(0)

    /** Copies a cookie file to where yt-dlp may read it. Returns its path. Not for the main thread. */
    fun importCookies(context: Context, source: Uri): String {
        val bytes = context.contentResolver.openInputStream(source)?.use { YtDlpFiles.read(it, COOKIES_LIMIT) } ?: throw IOException("$source is empty")
        val file = File(context.noBackupFilesDir, COOKIES_FILE)
        YtDlpCookies.save(file, bytes)
        return file.absolutePath
    }

    /** The screen on which the user signs in to YouTube. Its result has the cookie file as `path`. */
    fun youTubeSession(context: Context, saveLabel: String, hint: String, errorLabel: String): Intent =
        Intent(context, YouTubeSessionActivity::class.java).putExtra("saveLabel", saveLabel).putExtra("hint", hint).putExtra("errorLabel", errorLabel)
}
