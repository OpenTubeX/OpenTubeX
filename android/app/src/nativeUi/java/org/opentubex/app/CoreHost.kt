package org.opentubex.app

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebView
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebMessagePortCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.getcapacitor.Bridge
import com.getcapacitor.Plugin
import com.getcapacitor.PluginLoadException
import com.getcapacitor.PluginManager
import com.getcapacitor.ServerPath
import java.net.CookieHandler
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.serialization.json.encodeToJsonElement
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.CoreTransport
import org.opentubex.app.core.t
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.WindowEventInput
import org.opentubex.app.shell.VisibilityInput

/**
 * Runs the shared core (src/nativeCore) in a WebView that is never shown. The
 * interface is native; this page only holds the library, YouTube, platform and
 * sync code, and calls the same plugins as the WebView interface does.
 *
 * Main thread only, apart from the port's own thread.
 */
@SuppressLint("StaticFieldLeak") // Holds the application context only.
internal object CoreHost {
    private const val TAG = "OpenTubeXCore"
    private const val RESTART_WINDOW_MS = 60_000L
    private const val MAX_RESTARTS = 3
    private const val PORT_MESSAGE = "opentubex-core"
    /** Android stops the activity for a moment while other windows of the app open. */
    private const val HIDE_DELAY_MS = 250L
    private const val LAUNCHER_RETURN_MS = 10_000L
    private const val IDLE_CHECK_MS = 1_000L
    /** Long enough for a slow device that starts everything at once. The library has as long again. */
    private const val LOAD_LIMIT_S = 45
    private val MAIN = Handler(Looper.getMainLooper())
    private val ORIGIN: Uri = Uri.parse("https://localhost")
    private val portThread = HandlerThread("opentubex-core-port").apply { start() }
    private var bridge: Bridge? = null
    private var application: Context? = null
    /** When the page ended recently, to stop replacing one that cannot run. */
    private val restarts = ArrayDeque<Long>()
    /** Android kept ending the page while the app was hidden, so the next one waits for the app to show. */
    private var isPaused = false
    /** Notification taps that wait for the plugin that handles them. */
    private val intents = ArrayList<Intent>()

    private val visibility = MutableStateFlow(VisibilityInput(active = true, visible = true))
    @Volatile private var isRefreshing = false

    /** Plugins that the shared code calls. Those of the window, media and haptics belong to the interface. */
    private val plugins: List<Class<out Plugin>> = buildList {
        add(CoreUiPlugin::class.java)
        add(AndroidProxyPlugin::class.java)
        add(SecretStoragePlugin::class.java)
        add(AndroidLocalNetworkPlugin::class.java)
        add(DlnaPlugin::class.java)
        add(ChromecastPlugin::class.java)
        add(PoTokenPlugin::class.java)
        if (BuildConfig.BUNDLES_YT_DLP) add(YtDlpPlugin::class.java)
        add(AndroidStoragePlugin::class.java)
        add(LocalFilesPlugin::class.java)
        add(LibraryDatabasePlugin::class.java)
        add(SubscriptionRefreshPlugin::class.java)
        add(BackgroundSyncPlugin::class.java)
        add(SabrHttpPlugin::class.java)
        add(AndroidHttpPlugin::class.java)
        add(VoiceOverHttpPlugin::class.java)
        add(AndroidSharePlugin::class.java)
        add(HomeWidgetsPlugin::class.java)
        add(AppUpdatePlugin::class.java)
    }

    /** The published plugins that work without a window, by their class names. */
    private val PACKAGED = setOf("LocalNotificationsPlugin", "FilesystemPlugin", "DevicePlugin", "ClipboardPlugin", "SettingsLauncherPlugin")

    private fun packagedPlugins(context: Context): List<Class<out Plugin>> = try {
        PluginManager(context.assets).loadPluginClasses().filter { it.simpleName in PACKAGED }
    } catch (error: PluginLoadException) {
        Log.e(TAG, "Failed to load the packaged plugins", error)
        emptyList()
    }

    /** Called once per process, before the first [start]. */
    fun initialize() {
        Core.scope.launch {
            // Again for every page, as a new one counts itself as visible.
            CoreTransport.connections.collectLatest { connection ->
                if (connection > 0) visibility.collect { send("shell.visibility", it) }
            }
        }
        SubscriptionRefreshWorker.observeRendererActive { isRefreshing = it }
    }

    private suspend inline fun <reified Input> send(method: String, input: Input) {
        try {
            CoreTransport.call(method, Core.json.encodeToJsonElement(input))
        } catch (error: CoreException) {
            Log.w(TAG, "$method failed: ${error.message}")
        }
    }

    fun start(context: Context) {
        MAIN.removeCallbacks(releaseWhenIdle)
        if (bridge != null) return
        Core.mutableState.value = Core.State.Starting
        application = context.applicationContext
        // Only one page may use the app's data, and this one replaces the hidden
        // renderer that syncs while the app is closed.
        BackgroundSyncRenderer.stop()
        val host = CoreHostActivity(context.applicationContext)
        val created = Bridge.Builder(host)
            .setPlugins(plugins + packagedPlugins(context))
            .setServerPath(ServerPath(ServerPath.PathType.ASSET_PATH, BuildConfig.WEB_ASSETS))
            .create()
        host.acceptResults()
        bridge = created
        // As in the WebView interface: keep native requests stateless, and keep
        // plugins away from frames when the top-frame-only bridge is unavailable.
        CookieHandler.setDefault(null)
        created.webView.removeJavascriptInterface("androidBridge")
        created.webViewClient = CoreWebViewClient(created)
        // Android may end pages of a hidden app first, but not while the app shows.
        created.webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, true)
        for (intent in intents) created.onNewIntent(intent)
        intents.clear()
        startedAt = SystemClock.elapsedRealtime()
        reportStall.begin()
    }

    private class CoreWebViewClient(bridge: Bridge) : OpenTubeXWebViewClient(bridge) {
        // Not Capacitor's listener, which misses a page that finishes before its progress reaches the app.
        override fun onPageFinished(view: WebView, url: String) {
            super.onPageFinished(view, url)
            connect(view)
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            Log.w(TAG, "The core's page ended, crashed: ${detail.didCrash()}")
            // This client still runs, so replace the page afterwards.
            MAIN.post { if (bridge?.webView === view) restart() }
            return true
        }
    }

    private var startedAt = 0L

    /** A WebView that does not work, or a page that never answers, would leave the placeholders there for good. */
    private val reportStall = object : Runnable {
        /** Counted one by one, as Android can freeze the app for longer than the limit. */
        private var seconds = 0
        private var wasReady = false

        fun begin() {
            seconds = 0
            wasReady = false
            MAIN.postDelayed(this, 1_000)
        }

        override fun run() {
            val isReady = Core.state.value == Core.State.Ready
            if (Core.isLibraryLoaded || Core.state.value is Core.State.Failed) return
            if (isReady && !wasReady) {
                wasReady = true
                seconds = 0
            }
            if (++seconds < LOAD_LIMIT_S) {
                MAIN.postDelayed(this, 1_000)
                return
            }
            val problem = if (isReady) "The library did not load" else "The core did not start"
            val version = OutdatedWebView.installedVersion()
            Log.e(TAG, "$problem, WebView $version")
            Core.fail("$problem within $LOAD_LIMIT_S seconds. Android System WebView: $version")
        }
    }

    /**
     * Loads a new page after Android ended the last one to free memory. The
     * databases are safe, as every finished write is already in them.
     */
    private fun restart() {
        val context = application ?: return
        if (bridge == null) return
        destroy()
        val now = SystemClock.elapsedRealtime()
        restarts.addLast(now)
        while (restarts.first() < now - RESTART_WINDOW_MS) restarts.removeFirst()
        if (restarts.size > MAX_RESTARTS) {
            if (visibility.value.visible != false) Core.fail(t("Storage Startup Error.Message")) else isPaused = true
            return
        }
        start(context)
    }

    /** Loads a new page after the user asked for it, such as when the library could not be read. */
    fun retry(context: Context) {
        restarts.clear()
        isPaused = false
        // The next page would share a process that hangs.
        val view = bridge?.webView
        if (view != null && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_VIEW_RENDERER_TERMINATE)) WebViewCompat.getWebViewRenderProcess(view)?.terminate()
        destroy()
        start(context)
    }

    private fun destroy() {
        val ended = bridge ?: return
        Core.disconnect()
        MAIN.removeCallbacks(reportStall)
        bridge = null
        // Plugins release their holds and close the databases after queued writes.
        ended.onDestroy()
        ended.onDetachedFromWindow()
    }

    private fun connect(webView: WebView) {
        val (own, core) = WebViewCompat.createWebMessageChannel(webView)
        own.setWebMessageCallback(Handler(portThread.looper), object : WebMessagePortCompat.WebMessageCallbackCompat() {
            override fun onMessage(port: WebMessagePortCompat, message: WebMessageCompat?) {
                message?.data?.let(CoreTransport::onMessage)
            }
        })
        CoreTransport.connect { text -> own.postMessage(WebMessageCompat(text)) }
        WebViewCompat.postWebMessage(webView, WebMessageCompat(PORT_MESSAGE, arrayOf(core)), ORIGIN)
        Log.i(TAG, "Connected to the core after ${SystemClock.elapsedRealtime() - startedAt} ms")
    }

    /** Passes on the tap on a notification that a plugin showed. */
    fun deliver(intent: Intent) {
        val running = bridge
        if (running == null) intents += intent else running.onNewIntent(intent)
    }

    /** Dispatches one of the window events that shared code saves and syncs on. */
    fun windowEvent(name: String) {
        if (bridge == null) return
        Core.scope.launch { send("shell.windowEvent", WindowEventInput(name)) }
    }

    // Visibility

    /** The activity started or stopped. Leaving counts as hidden only once it lasts. */
    fun setActive(active: Boolean) {
        MAIN.removeCallbacks(hide)
        if (active) {
            visibility.value = VisibilityInput(active = true, visible = true)
            PlayerSlot.onVisibilityChanged(true)
            if (isPaused) application?.let(::retry)
        } else {
            visibility.value = VisibilityInput(active = false, visible = true)
            MAIN.postDelayed(hide, HIDE_DELAY_MS)
        }
    }

    private val hide = object : Runnable {
        override fun run() {
            // The launcher stops the activity for a moment while it returns to its task.
            if (LauncherActivity.isReturningToApp()) {
                MAIN.postDelayed(this, LAUNCHER_RETURN_MS)
                return
            }
            visibility.value = VisibilityInput(active = false, visible = false)
            PlayerSlot.onVisibilityChanged(false)
        }
    }

    // Lifetime

    /** Work that ends well only while the core runs. */
    private val isNeeded get() = isRefreshing || BackgroundSync.isActive() || CastService.isRunning() || DlnaCastService.isRunning()

    /**
     * The user removed the task or left the app. A core that stays would keep
     * the periodic sync away, so it only finishes what already runs.
     */
    fun onTaskRemoved() {
        windowEvent("task-removed")
        MAIN.removeCallbacks(releaseWhenIdle)
        // Lets the event above reach the page, which saves on it.
        MAIN.postDelayed(releaseWhenIdle, IDLE_CHECK_MS)
    }

    private val releaseWhenIdle = object : Runnable {
        override fun run() {
            if (CoreHostActivity.shown != null) return
            if (isNeeded) {
                MAIN.postDelayed(this, IDLE_CHECK_MS)
                return
            }
            destroy()
            Core.forgetProfile()
        }
    }
}
