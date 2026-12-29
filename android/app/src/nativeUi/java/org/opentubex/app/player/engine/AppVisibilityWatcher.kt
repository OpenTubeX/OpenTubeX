package org.opentubex.app.player.engine

import android.app.Activity
import android.app.Application
import android.os.Bundle

/** Tells whether any of the app's activities is on the screen, which includes the Picture-in-Picture window. */
internal class AppVisibilityWatcher(application: Application, private val onChange: (isVisible: Boolean) -> Unit) : Application.ActivityLifecycleCallbacks {
    private var started = 0

    val isVisible get() = started > 0

    init { application.registerActivityLifecycleCallbacks(this) }

    override fun onActivityStarted(activity: Activity) {
        if (started++ == 0) onChange(true)
    }

    override fun onActivityStopped(activity: Activity) {
        // An activity that was started before this existed is not counted.
        if (started == 0) return
        // A rotation replaces the activity without the app leaving the screen.
        if (--started == 0 && !activity.isChangingConfigurations) onChange(false)
    }

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
    override fun onActivityResumed(activity: Activity) {
        if (started == 0) onActivityStarted(activity)
    }
    override fun onActivityPaused(activity: Activity) {}
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
    override fun onActivityDestroyed(activity: Activity) {}
}
