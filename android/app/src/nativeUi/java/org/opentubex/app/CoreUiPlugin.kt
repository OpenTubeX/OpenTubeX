package org.opentubex.app

import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * What the shared code asks the system, under the name of the WebView
 * interface's plugin. The Compose interface owns everything about windows.
 */
@CapacitorPlugin(name = "AndroidUi")
class CoreUiPlugin : Plugin() {
    private data class NetworkState(val metered: Boolean, val roaming: Boolean) {
        fun toJson() = JSObject().put("metered", metered).put("roaming", roaming)!!
    }

    private val main = Handler(Looper.getMainLooper())
    private val connectivity get() = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    private var reported: NetworkState? = null
    private val roaming by lazy { NetworkRoaming(context) { capabilities, isRoaming -> report(NetworkState(isMetered(capabilities), isRoaming)) } }
    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
            val state = NetworkState(isMetered(capabilities), NetworkRoaming.isRoaming(context, network, capabilities))
            main.post { report(state) }
        }

        override fun onAvailable(network: Network) {
            main.post { roaming.listen() }
        }
    }

    /** Networks repeat their state with every change of the signal. */
    private fun report(state: NetworkState) {
        if (state == reported) return
        reported = state
        notifyListeners("networkStateChange", state.toJson())
    }

    override fun load() {
        // Settings start with lighter defaults on TVs, which the page needs to
        // know before its scripts run. Capacitor's own way reads the script from
        // the folder of the WebView interface, which this build leaves out.
        if (Television.isTelevision(context) && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(bridge.webView, "globalThis.opentubexTelevision = true", setOf(bridge.localUrl))
        }
        connectivity.registerDefaultNetworkCallback(networkCallback)
    }

    private fun isMetered(capabilities: NetworkCapabilities) = !capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)

    @PluginMethod
    fun getNetworkState(call: PluginCall) {
        val network = connectivity.activeNetwork
        val capabilities = network?.let(connectivity::getNetworkCapabilities)
        val isRoaming = capabilities != null && NetworkRoaming.isRoaming(context, network, capabilities)
        call.resolve(NetworkState(connectivity.isActiveNetworkMetered, isRoaming).toJson())
    }

    @PluginMethod
    fun getSystemLocale(call: PluginCall) {
        call.resolve(JSObject().put("locale", AppLocale.systemLocales(context)[0].toLanguageTag()))
    }

    @PluginMethod
    fun setAppLocale(call: PluginCall) {
        main.post {
            AppLocale.set(context, call.getString("locale", ""))
            call.resolve()
        }
    }

    @PluginMethod
    fun getBackgroundState(call: PluginCall) {
        main.post { call.resolve(JSObject().put("batteryExempt", BatteryOptimization.isExempt(context)).put("suspension", PlaybackSuspension.last())) }
    }

    @PluginMethod
    fun getTelevision(call: PluginCall) {
        call.resolve(JSObject().put("television", Television.isTelevision(context)))
    }

    @PluginMethod
    fun getDeviceArchitecture(call: PluginCall) {
        call.resolve(JSObject().put("architecture", Build.SUPPORTED_ABIS.firstOrNull() ?: ""))
    }

    @PluginMethod
    fun isLauncherReturnInProgress(call: PluginCall) {
        call.resolve(JSObject().put("inProgress", LauncherActivity.isReturningToApp()))
    }

    /** The core started on this WebView, so later launches need not warn about its version. */
    @PluginMethod
    fun reportOutdatedWebViewStarted(call: PluginCall) {
        main.post {
            OutdatedWebView.markStarted(context, bridge.webView)
            call.resolve()
        }
    }

    @PluginMethod
    fun exitApp(call: PluginCall) {
        main.post {
            call.resolve()
            MainActivity.finishShown()
        }
    }

    @PluginMethod
    fun restartApp(call: PluginCall) {
        main.post {
            val restart = Intent(context, RestartActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
                .putExtra(RestartActivity.EXTRA_PROCESS_ID, android.os.Process.myPid())
            try {
                context.startActivity(restart)
                call.resolve()
            } catch (error: RuntimeException) {
                call.reject("Unable to restart app", error)
            }
        }
    }

    override fun handleOnDestroy() {
        connectivity.unregisterNetworkCallback(networkCallback)
        roaming.stop()
        main.removeCallbacksAndMessages(null)
        super.handleOnDestroy()
    }
}
