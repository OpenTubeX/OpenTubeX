package org.opentubex.app

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.view.View
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleRegistry
import com.getcapacitor.CapacitorWebView

/** What the core's plugins need of the activity on screen. */
internal interface ShownActivity {
    fun startForResult(intent: Intent, onResult: (resultCode: Int, data: Intent?) -> Unit)
    fun requestPermissions(permissions: Array<String>, onResult: (granted: Map<String, Boolean>) -> Unit)
}

/**
 * Stands in for the activity that a Capacitor bridge requires, see
 * BackgroundSyncHost. Android never creates or shows it: it has no window, and
 * passes on what plugins open to the activity on screen. The manifest gives its
 * name to that activity as well, since plugins put it into notifications.
 */
@SuppressLint("StaticFieldLeak") // Its context is the application.
internal class CoreHostActivity(private val application: Context) : AppCompatActivity() {
    private val webView: CapacitorWebView

    /** The lifecycle that plugins register their results with. Null while the superclass constructs. */
    private val results: LifecycleRegistry?

    /** Requests that a shown activity has not answered yet. */
    private val open = HashSet<Int>()

    init {
        attachBaseContext(application)
        intent = Intent(Intent.ACTION_MAIN)
        webView = HiddenWebView(application)
        results = LifecycleRegistry(this)
        results.currentState = Lifecycle.State.CREATED
        ActivityCompat.setPermissionCompatDelegate(PermissionForwarding)
        instance = this
    }

    override val lifecycle: Lifecycle get() = results ?: super.lifecycle

    /** Capacitor's bridge builder looks up the WebView in the activity's layout. */
    @Suppress("UNCHECKED_CAST")
    override fun <T : View?> findViewById(id: Int): T = (if (id == com.getcapacitor.android.R.id.webview) webView else null) as T

    override fun startActivity(intent: Intent, options: Bundle?) {
        val activity = shown as Activity?
        if (activity != null) activity.startActivity(intent, options)
        else application.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), options)
    }

    override fun startActivity(intent: Intent) = startActivity(intent, null)

    @Deprecated("Deprecated in Java")
    override fun startActivityForResult(intent: Intent, requestCode: Int, options: Bundle?) {
        open += requestCode
        val activity = shown
        if (activity == null) deliver(requestCode, Activity.RESULT_CANCELED, null)
        else activity.startForResult(intent) { resultCode, data -> deliver(requestCode, resultCode, data) }
    }

    override fun shouldShowRequestPermissionRationale(permission: String): Boolean =
        (shown as Activity?)?.shouldShowRequestPermissionRationale(permission) ?: false

    /** Ends what plugins still wait for when the activity that would answer is gone. */
    fun cancelOpenRequests() {
        for (code in open.toList()) deliver(code, Activity.RESULT_CANCELED, null)
    }

    /**
     * The registry keeps results until their owner starts, and plugins register
     * new callbacks only while it has not started. So it starts for the moment.
     */
    private fun deliver(requestCode: Int, resultCode: Int, data: Intent?) {
        if (!open.remove(requestCode)) return
        activityResultRegistry.dispatchResult(requestCode, resultCode, data)
        results?.currentState = Lifecycle.State.STARTED
        results?.currentState = Lifecycle.State.CREATED
    }

    private object PermissionForwarding : ActivityCompat.PermissionCompatDelegate {
        override fun requestPermissions(activity: Activity, permissions: Array<out String>, requestCode: Int): Boolean {
            val host = activity as? CoreHostActivity ?: return false
            host.open += requestCode
            fun answer(granted: Map<String, Boolean>) = host.deliver(requestCode, Activity.RESULT_OK, permissionResult(permissions, granted))
            val target = shown
            if (target == null) answer(emptyMap()) else target.requestPermissions(arrayOf(*permissions), ::answer)
            return true
        }

        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?): Boolean = false

        /** As ComponentActivity passes the system's answer on, which the permission contracts read. */
        private fun permissionResult(permissions: Array<out String>, granted: Map<String, Boolean>): Intent = Intent()
            .putExtra("androidx.activity.result.contract.extra.PERMISSIONS", arrayOf(*permissions))
            .putExtra(
                "androidx.activity.result.contract.extra.PERMISSION_GRANT_RESULTS",
                IntArray(permissions.size) {
                    if (granted[permissions[it]] == true) android.content.pm.PackageManager.PERMISSION_GRANTED else android.content.pm.PackageManager.PERMISSION_DENIED
                },
            )
    }

    companion object {
        /** The activity on screen, or null while the app has none. */
        var shown: ShownActivity? = null
            set(value) {
                if (value == null) instance?.cancelOpenRequests()
                field = value
            }

        private var instance: CoreHostActivity? = null
    }
}
