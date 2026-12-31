package org.opentubex.app.design

import android.app.UiModeManager
import android.content.Context
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.view.ViewGroup
import android.view.Window
import android.view.WindowManager
import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.toArgb
import androidx.core.view.WindowCompat

/** The brightness that decides between dark and light content on a color, as `calculateColorLuminance()` does. */
internal fun Color.isBright(): Boolean = 0.299f * red + 0.587f * green + 0.114f * blue > 0.5f

/** The parts of the interface that reach behind the bars, from the bottom up as they are drawn. */
internal enum class BarLevel { Page, Drawer, PageSheet, Organizer, Settings, Tutorial, Layer, Splash, StorageError, Dialog }

/** What a part of the interface has behind the status bar and the navigation bar. */
private class BarSurface(val level: BarLevel) {
    var top by mutableStateOf(Color.Transparent)
    var bottom by mutableStateOf(Color.Transparent)
}

/** From the bottom up, all above the background of the page. */
private val surfaces = mutableStateListOf<BarSurface>()

/**
 * Tells what the caller draws behind the bars of the system, for icons that are
 * readable on it. What is below shows through where a color is translucent.
 * On the same [level], later callers are above earlier ones. So a layer calls
 * it as long as it is there, also while nothing of it is behind the bars.
 */
@Composable
internal fun BehindSystemBars(level: BarLevel, top: Color = Color.Transparent, bottom: Color = Color.Transparent) {
    val surface = remember { BarSurface(level) }
    SideEffect {
        surface.top = top
        surface.bottom = bottom
    }
    DisposableEffect(surface) {
        // A resize composes parts again that are below what is open.
        surfaces.add(surfaces.indexOfLast { it.level <= level } + 1, surface)
        onDispose { surfaces -= surface }
    }
}

/** Icons for the bars over [window]. Those of dialogs have icons of their own. */
@Composable
internal fun BarIcons(window: Window, page: Color) {
    val top = surfaces.fold(page) { below, surface -> surface.top.compositeOver(below) }
    val bottom = surfaces.fold(page) { below, surface -> surface.bottom.compositeOver(below) }
    SideEffect { window.setBarIcons(top, bottom) }
}

/** The icons of the system's bars, and the window's own color for the moments before a page has drawn. */
@Composable
internal fun SystemBars(colors: OtxColors) {
    val activity = LocalActivity.current ?: return
    val background = colors.background
    val followsSystem = Themes.followsSystem
    // A preview only lasts as long as a color is being picked, which the system need not hear of.
    val previews = Themes.isPreviewing
    BarIcons(activity.window, background)
    LaunchedEffect(activity, background, followsSystem, previews) {
        activity.window.setBackgroundDrawable(ColorDrawable(background.toArgb()))
        if (!previews) setNightMode(activity, followsSystem, isDark = !background.isBright())
    }
}

/** Picks icons that are readable on what is behind the status bar and the navigation bar. */
internal fun Window.setBarIcons(top: Color, bottom: Color) {
    WindowCompat.getInsetsController(this, decorView).run {
        isAppearanceLightStatusBars = top.isBright()
        isAppearanceLightNavigationBars = bottom.isBright()
    }
}

/** For a window above the interface that covers all of it, whose content continues behind the system bars. */
@Suppress("DEPRECATION")
internal fun Window.coverScreen() {
    setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    // The system would dim what is behind in an animation of its own, which starts late.
    clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
    setWindowAnimations(0)
    WindowCompat.setDecorFitsSystemWindows(this, false)
    drawBehindCutout()
    // Android fills the bars with black without it.
    addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS)
    statusBarColor = android.graphics.Color.TRANSPARENT
    navigationBarColor = android.graphics.Color.TRANSPARENT
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) isNavigationBarContrastEnforced = false
}

/** Lays a window out behind the display cutout too, as Android 15 enforces. Every window of the app has to, so that all get the same insets. */
internal fun Window.drawBehindCutout() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return
    attributes = attributes.apply {
        layoutInDisplayCutoutMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
        else WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
    }
}

/**
 * Android draws the start screen before the app runs, in the color scheme it
 * remembers for the app. A theme that does not follow the system keeps its own.
 */
private fun setNightMode(context: Context, followsSystem: Boolean, isDark: Boolean) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
    context.getSystemService(UiModeManager::class.java)?.setApplicationNightMode(
        when {
            followsSystem -> UiModeManager.MODE_NIGHT_AUTO
            isDark -> UiModeManager.MODE_NIGHT_YES
            else -> UiModeManager.MODE_NIGHT_NO
        },
    )
}

