package org.opentubex.app

import android.app.Activity
import android.app.ActivityManager
import android.content.ComponentCallbacks2
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.os.Bundle
import android.os.LocaleList
import android.util.Log
import android.view.KeyEvent
import android.view.KeyboardShortcutGroup
import android.view.Menu
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.view.WindowManager
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.graphics.Color as ComposeColor
import androidx.compose.ui.graphics.toArgb
import androidx.core.content.getSystemService
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.OkHttpClient
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.CoreTransport
import org.opentubex.app.core.LastPage
import org.opentubex.app.core.Settings
import org.opentubex.app.core.Translations
import org.opentubex.app.design.KeyUse
import org.opentubex.app.design.Otx
import org.opentubex.app.design.Themes
import org.opentubex.app.design.drawBehindCutout
import org.opentubex.app.design.setBarIcons
import org.opentubex.app.design.setOtxContent
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.settings.SettingsFiles
import org.opentubex.app.shell.CoreRequests
import org.opentubex.app.shell.HostedOverlays
import org.opentubex.app.shell.Incoming
import org.opentubex.app.shell.IncomingIntents
import org.opentubex.app.shell.NoInput
import org.opentubex.app.shell.PageSheetSlot
import org.opentubex.app.shell.PlayerSlot
import org.opentubex.app.shell.PrivateInput
import org.opentubex.app.shell.SettingsWindow
import org.opentubex.app.shell.ShellActions
import org.opentubex.app.shell.ShellCache
import org.opentubex.app.shell.ShellRoot
import org.opentubex.app.shell.TvScreenMargin
import org.opentubex.app.shell.bars.NavigationRailState
import org.opentubex.app.shell.isPageCovered
import org.opentubex.app.shell.keys.Gamepad
import org.opentubex.app.shell.keys.MouseMenu
import org.opentubex.app.shell.keys.PageKeys
import org.opentubex.app.shell.keys.PanelTabs
import org.opentubex.app.shell.keys.Shortcuts
import org.opentubex.app.shell.keys.withScrollSpeed
import org.opentubex.app.shell.organizer.Organizer
import org.opentubex.app.shell.organizer.TabPreviews
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.pages.PageFocus
import org.opentubex.app.shell.panels.Tutorial
import org.opentubex.app.shell.search.SearchState
import org.opentubex.app.shell.tabs.TabMemory
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.ui.installImageLoader
import org.opentubex.app.shell.updateShortcuts

/** The app's one activity. What it draws is in the shell package, and the shared code runs in [CoreHost]. */
class MainActivity : AppCompatActivity(), ShownActivity {
    private lateinit var appLock: AppLock
    private lateinit var idleRefreshRate: IdleRefreshRate
    private var statusBarSwipes: StatusBarSwipeFilter? = null
    private var hasTransientBars = false
    private var locales: LocaleList? = null
    private var isTelevision by mutableStateOf(false)

    /** The one whose activity is open, then those that wait, as a result does not say which request it is for. */
    private val activityRequests = ArrayDeque<ActivityRequest>()
    private val results = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        endActivityRequest(result.resultCode, result.data)
    }
    /** The one that Android shows, then those that wait, as it cancels a request that comes while another is open. */
    private val permissionRequests = ArrayDeque<PermissionRequest>()
    private val permissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        val answered = permissionRequests.removeFirstOrNull()
        permissionRequests.firstOrNull()?.let(::show)
        answered?.onResult?.invoke(granted)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        // The launch theme only shows the splash.
        setTheme(R.style.AppTheme_NoActionBar)
        // Android recreates an activity with the intent that first opened it.
        // Handle a link or share when it arrives, not again when the app comes
        // back from Recents, is restored after the system stopped it, or is
        // relaunched after an update replaced it in the foreground, which leaves
        // neither a saved state nor a flag.
        val launch = intent
        val isReplayed = LaunchIntents.record(this, launch) || savedInstanceState != null ||
            launch.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
        if (isReplayed) intent = Intent(Intent.ACTION_MAIN)

        // It would pick the icons of the bars again whenever the display turns, for the color scheme of the system instead of the theme.
        fun bars() = WindowCompat.getInsetsController(window, window.decorView)
        enableEdgeToEdge(
            SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { !bars().isAppearanceLightStatusBars },
            SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { !bars().isAppearanceLightNavigationBars },
        )
        super.onCreate(savedInstanceState)
        // The interface makes room for the keyboard itself. Otherwise Android would move the whole window up as well.
        @Suppress("DEPRECATION") window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        window.drawBehindCutout()
        val background = StartupBackground.getColor(this)
        StartupBackground.apply(window, background)
        window.setBarIcons(ComposeColor(background), ComposeColor(background))
        setTransientSystemBars(false)
        startProcess()
        if (wasClosed) startOver()
        CoreHostActivity.shown = this
        // An activity that ends in a small window never tells that it left it.
        PlayerSlot.isInPictureInPicture = isInPictureInPictureMode
        if (savedInstanceState == null) SettingsFiles.cancelRequests() else SettingsFiles.moveRequests(activityResultRegistry)
        CoreRequests.startActivity = ::startActivity
        ShellActions.finishApp = ::exit
        idleRefreshRate = IdleRefreshRate(window)
        locales = resources.configuration.locales
        isTelevision = Television.isTelevision(this)
        appLock = createAppLock(this) { findViewById(android.R.id.content) }

        setOtxContent {
            // Creating the core's WebView blocks this thread, so the first frame goes before it.
            LaunchedEffect(Unit) {
                withFrameNanos {}
                withFrameNanos {}
                CoreHost.start(this@MainActivity)
                clearStaleSessions()
            }
            LaunchedEffect(Translations.catalog) {
                Core.awaitReady()
                withContext(Dispatchers.Default) { updateShortcuts(this@MainActivity) }
            }
            SaveThemeColors()
            TvScreenMargin(isTelevision)
            PrivateInput { ShellRoot(onRetry = { CoreHost.retry(this@MainActivity) }) }
        }
        lifecycleScope.launch { repeatOnLifecycle(Lifecycle.State.STARTED) { TabMemory.watch() } }
        window.decorView.post(::restoreTaskIcon)
        OutdatedWebView.warnIfNeeded(this, OutdatedWebView.installedVersion())
        if (!isReplayed) open(launch)
    }

    /** The next start shows the theme's background before anything can draw, also when the system has changed its color scheme until then. */
    @Composable
    private fun SaveThemeColors() {
        val color = Otx.colors.background.toArgb()
        val backgrounds = Themes.backgrounds
        val accents = Themes.accents
        val followsSystem = Themes.followsSystem
        val state by Core.state.collectAsState()
        if (state !is Core.State.Ready) return
        LaunchedEffect(color) { StartupBackground.apply(window, color) }
        // For notifications, which also show while no interface runs
        if (accents != null) LaunchedEffect(accents) { ThemeAccent.save(this@MainActivity, accents.first.toArgb(), accents.second.toArgb()) }
        if (backgrounds != null) LaunchedEffect(backgrounds, followsSystem) {
            val (light, dark) = backgrounds
            if (!followsSystem) return@LaunchedEffect StartupBackground.save(this@MainActivity, light.toArgb(), false)
            for ((mode, background) in listOf(Configuration.UI_MODE_NIGHT_NO to light, Configuration.UI_MODE_NIGHT_YES to dark)) {
                StartupBackground.save(createConfigurationContext(Configuration().apply { uiMode = mode }), background.toArgb(), true)
            }
        }
    }

    /** What lives as long as the process. */
    private fun startProcess() {
        if (isProcessStarted) return
        isProcessStarted = true
        // First, as it reads on a thread of its own what the first frame needs.
        Translations.restore(this)
        Settings.restore(this)
        ShellCache.restore(this)
        LastPage.restore(this, AppLock.isEnabled(this))
        connectAreas(applicationContext)
        TabPreviews.start(this)
        installImageLoader { OkHttpClient.Builder().proxyAuthenticator(AndroidProxy.proxyAuthenticator()).addNetworkInterceptor(InstancePictures).build() }
        CoreHost.initialize()
        CoreRequests.start()
        Core.initialize()
        InstancePictures.start()
        TabStore.start(this)
        IncomingIntents.start()
        Shortcuts.start()
        val application = applicationContext
        Thread({ OpenTubeXNotificationChannels.createAll(application) }, "otx-notif-channels").start()
        Core.scope.launch {
            // Again for each core, as a new one starts without its services.
            Core.generation.collect { if (it > 0) launch { startCoreServices() } }
        }
    }

    /** The process outlived the closed app, whose windows, searches and incognito tabs are gone for good. */
    private fun startOver() {
        wasClosed = false
        SettingsWindow.close()
        Organizer.close()
        SearchState.close()
        HostedOverlays.open.toList().forEach(HostedOverlays::close)
        TabStore.reopen()
    }

    private suspend fun startCoreServices() {
        try {
            if (Core.call<Boolean>("shell.showsTutorial")) withContext(Dispatchers.Main) { Tutorial.open() }
            CoreTransport.call("shell.start")
        } catch (error: CoreException) {
            Log.e("Shell", "Failed to start the services", error)
        }
    }

    private fun clearStaleSessions() {
        if (hasClearedSessions) return
        hasClearedSessions = true
        YouTubeSessionProfile.clearStaleSessions(this)
    }

    private fun restoreTaskIcon() {
        try {
            AppIconPlugin.updateTaskIcon(this)
        } catch (error: PackageManager.NameNotFoundException) {
            Log.e("AppIcon", "Unable to restore recent apps icon", error)
        } catch (error: RuntimeException) {
            Log.e("AppIcon", "Unable to restore recent apps icon", error)
        }
    }

    // Lifecycle

    override fun onStart() {
        // Android can freeze or firewall a hidden app, so a server may have closed
        // a kept-alive connection unseen. Close those tunnels before the core
        // learns that the app shows and reuses them, which would wait for a reply
        // that never comes. Tunnels that kept streaming stay.
        hiddenAt?.let(AndroidProxy::closeStaleTunnels)
        WebViewNetworkState.refresh()
        super.onStart()
        appLock.onStart()
        AppVisibility.setVisible(true)
        SubscriptionRefreshWorker.onAppVisibilityChanged(this)
        BackgroundSync.onAppVisibilityChanged(this)
        CoreHost.setActive(true)
    }

    override fun onResume() {
        super.onResume()
        LauncherActivity.finishReturn()
        appLock.onResume()
    }

    override fun onStop() {
        hiddenAt = AndroidProxyRelay.clock.asLong
        appLock.onStop()
        AppVisibility.setVisible(false)
        SubscriptionRefreshWorker.onAppVisibilityChanged(this)
        BackgroundSync.onAppVisibilityChanged(this)
        HomeWidgets.saveWaiting()
        TabStore.flush()
        LastPage.save(AppLock.isEnabled(this))
        CoreHost.setActive(false)
        super.onStop()
    }

    override fun onDestroy() {
        if (CoreHostActivity.shown === this) {
            if (isFinishing) {
                wasClosed = true
                WatchSessions.closeAll()
            }
            CoreHostActivity.shown = null
            CoreRequests.startActivity = {}
            ShellActions.finishApp = {}
        }
        ShellOverlays.closeAll()
        if (isFinishing) CoreHost.onTaskRemoved()
        super.onDestroy()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        // Recents keeps the app resumed, so losing the focus is the last event
        // before a swipe there removes the task and Android ends the process.
        CoreHost.windowEvent(if (hasFocus) "window-focus" else "window-blur")
        if (!hasFocus) TabStore.flush()
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        @Suppress("DEPRECATION") // Android 14 and later no longer report the pressure while the app shows.
        val isShort = level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL ||
            // Every app that is out of view for a while gets this, however much memory is free.
            level >= ComponentCallbacks2.TRIM_MEMORY_BACKGROUND && getSystemService<ActivityManager>()?.let { manager -> ActivityManager.MemoryInfo().also(manager::getMemoryInfo).lowMemory } == true
        if (isShort) TabMemory.unload()
    }

    private var exiting: Job? = null

    /** Leaves the app once the core has finished its writes. */
    private fun exit() {
        exiting = lifecycleScope.launch {
            withTimeoutOrNull(EXIT_TIMEOUT_MS) {
                try {
                    CoreTransport.call("shell.exit")
                } catch (error: CoreException) {
                    Log.w("Shell", "The core ended before it finished", error)
                }
            }
            close()
        }
    }

    private fun close() {
        // Android can end this activity only after the next one has started.
        wasClosed = true
        finishAndRemoveTask()
    }

    // Links, shares, shortcuts and notifications

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // What the user opens meanwhile keeps the app open.
        exiting?.cancel()
        open(intent)
    }

    private fun open(intent: Intent) {
        // Opening an upload notification marks its entry read.
        UploadNotifications.recordDismissed(this, intent)
        if (intent.action == PEERTUBE_REDIRECT_ACTION) intent.action = Intent.ACTION_VIEW
        if (intent.hasExtra(LOCAL_NOTIFICATION_EXTRA)) CoreHost.deliver(intent)
        else LocalFiles.getOpenedFile(this, intent)?.let { IncomingIntents.enqueue(Incoming.LocalFile(applicationContext, it)) } ?: IncomingIntents.receive(intent)
    }

    override fun startForResult(intent: Intent, onResult: (resultCode: Int, data: Intent?) -> Unit) {
        activityRequests += ActivityRequest(intent, onResult)
        if (activityRequests.size == 1) startActivity(activityRequests.first())
    }

    private fun startActivity(request: ActivityRequest) {
        try {
            results.launch(request.intent)
        } catch (error: RuntimeException) {
            Log.e("Shell", "No app handles ${request.intent}", error)
            endActivityRequest(Activity.RESULT_CANCELED, null)
        }
    }

    private fun endActivityRequest(resultCode: Int, data: Intent?) {
        val answered = activityRequests.removeFirstOrNull()
        activityRequests.firstOrNull()?.let { startActivity(it) }
        answered?.onResult?.invoke(resultCode, data)
    }

    private class ActivityRequest(val intent: Intent, val onResult: (resultCode: Int, data: Intent?) -> Unit)

    override fun requestPermissions(permissions: Array<String>, onResult: (granted: Map<String, Boolean>) -> Unit) {
        permissionRequests += PermissionRequest(permissions, onResult)
        if (permissionRequests.size == 1) show(permissionRequests.first())
    }

    private fun show(request: PermissionRequest) {
        permissions.launch(request.permissions)
    }

    private class PermissionRequest(val permissions: Array<String>, val onResult: (granted: Map<String, Boolean>) -> Unit)

    // Input and window

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        KeyUse.onKey(event)
        PageKeys.onKey(event)
        PageFocus.onKey(event)
        return handleKey(event).also { PageFocus.afterKey(event) }
    }

    private fun handleKey(event: KeyEvent): Boolean {
        if (appLock.interceptKeyEvent(event)) return true
        // TV boxes that run plain Android are recognized by their remote.
        if (Television.recordRemoteKey(this, event)) {
            isTelevision = true
            Core.launch("shell.remoteUsed", NoInput())
        }
        if (PlayerSlot.onKey(event)) return true
        if (Gamepad.handle(event, this) { PlayerSlot.onKey(it) || super.dispatchKeyEvent(it) }) return true
        return Shortcuts.handle(event) || PanelTabs.handle(event) || PageKeys.handle(event) { super.dispatchKeyEvent(event) } || closesWithEscape(event)
    }

    /** What lies over the page closes with Escape as with Back, unless it has a use for that key. */
    private fun closesWithEscape(event: KeyEvent): Boolean {
        if (event.keyCode != KeyEvent.KEYCODE_ESCAPE || event.action != KeyEvent.ACTION_DOWN || event.repeatCount > 0 || !event.hasNoModifiers()) return false
        val isMenuOpen = WatchSessions.current?.model?.controls?.isMenuOpen == true
        if (!isMenuOpen && !PlayerSlot.isFullscreen && !PageSheetSlot.isOpen && !SearchState.isOpen && !NavigationRailState.isDrawerOpen && !isPageCovered()) return false
        // The error covers all of that, and Back would leave the app instead.
        if (Core.state.value is Core.State.Failed) return false
        onBackPressedDispatcher.onBackPressed()
        return true
    }

    override fun dispatchGenericMotionEvent(event: MotionEvent): Boolean =
        Gamepad.handle(event, this) || super.dispatchGenericMotionEvent(event.withScrollSpeed())

    /** The system's own list of shortcuts, on tablets with a keyboard. */
    override fun onProvideKeyboardShortcuts(data: MutableList<KeyboardShortcutGroup>, menu: Menu?, deviceId: Int) {
        super.onProvideKeyboardShortcuts(data, menu, deviceId)
        data += Shortcuts.describe(this)
    }

    /** Android reports keys, mouse input and the start of touches here, but not their movement. */
    override fun onUserInteraction() {
        super.onUserInteraction()
        idleRefreshRate.onInteraction()
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        idleRefreshRate.onInteraction()
        if (MouseMenu.handle(event)) return true
        val filter = statusBarSwipes ?: StatusBarSwipeFilter(ViewConfiguration.get(this).scaledTouchSlop.toFloat()).also { statusBarSwipes = it }
        val action = event.actionMasked
        val isFromStatusBar = action == MotionEvent.ACTION_DOWN && hasTransientBars && event.rawY < statusBarHeight()
        return when (filter.onTouch(action, event.rawX, event.rawY, isFromStatusBar)) {
            StatusBarSwipeFilter.Decision.DROP -> true
            StatusBarSwipeFilter.Decision.CANCEL -> {
                val cancel = MotionEvent.obtain(event)
                cancel.action = MotionEvent.ACTION_CANCEL
                super.dispatchTouchEvent(cancel)
                cancel.recycle()
                true
            }
            else -> super.dispatchTouchEvent(event)
        }
    }

    private fun statusBarHeight() =
        ViewCompat.getRootWindowInsets(window.decorView)?.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.statusBars())?.top ?: 0

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // The activity keeps running when the language changes, and so does the lock screen built in the old one.
        if (newConfig.locales != locales) {
            locales = newConfig.locales
            appLock.onLocaleChanged()
        }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        PlayerSlot.onUserLeaveHint()
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        appLock.onPictureInPictureModeChanged(isInPictureInPictureMode)
        PlayerSlot.isInPictureInPicture = isInPictureInPictureMode
    }

    /**
     * Swiped bars stay by default, so that a second swipe can open the
     * notifications. Transient ones hide again on their own, for a player that
     * keeps the status bar hidden.
     */
    fun setTransientSystemBars(transientBars: Boolean) {
        hasTransientBars = transientBars
        WindowCompat.getInsetsController(window, window.decorView).systemBarsBehavior =
            if (transientBars) WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE else WindowInsetsControllerCompat.BEHAVIOR_DEFAULT
    }

    /** Lowers the display's refresh rate while a video plays and nothing is touched. */
    fun setIdleRefreshRateEnabled(enabled: Boolean) = idleRefreshRate.setEnabled(enabled)

    // Called by the plugin of the WebView interface, which this build does not load.
    fun prepareFullscreenRotation() {}
    fun coverFullscreenEntry(done: Runnable) = done.run()
    fun uncoverFullscreenEntry() {}

    companion object {
        /** The action PeerTube Redirect opens the links of PeerTube instances with. */
        private const val PEERTUBE_REDIRECT_ACTION = "dev.zwander.peertuberedirect.intent.action.OPEN_FEDI_LINK"
        /** Marks taps on notifications of the local notifications plugin. */
        private const val LOCAL_NOTIFICATION_EXTRA = "LocalNotificationId"
        private const val EXIT_TIMEOUT_MS = 2_500L

        private var isProcessStarted = false
        private var hasClearedSessions = false
        /** The user left the app, rather than Android replacing the activity. */
        private var wasClosed = false
        /** AndroidProxyRelay.clock when the app was last hidden, kept if Android recreates the activity. */
        private var hiddenAt: Long? = null

        internal fun finishShown() {
            (CoreHostActivity.shown as? MainActivity)?.close()
        }
    }
}
