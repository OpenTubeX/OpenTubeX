package org.opentubex.app.design

import android.content.Context
import android.os.Build
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import java.io.File
import java.util.Locale
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import org.opentubex.app.R
import org.opentubex.app.core.Core
import org.opentubex.app.core.replaceStartText

/** What the core's `theme.resolve` and `theme` slice send, see src/nativeCore/api/theme.js. */
@Serializable
internal data class ResolvedTheme(
    val dark: Boolean,
    val glow: Boolean = false,
    val colors: Map<String, String> = emptyMap(),
    val controlFill: Map<String, String> = emptyMap(),
    val dock: Map<String, String> = emptyMap(),
    /** In CSS pixels, by the names of their tokens. Only custom themes have some. */
    val blurs: Map<String, Int> = emptyMap(),
    val dockBlurs: Map<String, Int> = emptyMap(),
) {
    fun toPalette(): OtxPalette {
        val colors = OtxColors(dark, colors.toColors(), blurs.toBlurs())
        val fill = controlFill.toColors()
        val dock = colors.with(dock.toColors(), isDark = true, dockBlurs.toBlurs())
        return OtxPalette(colors, colors.with(fill), dock, dock.with(fill), glow)
    }

    private fun Map<String, Int>.toBlurs() = if (isEmpty()) OtxBlurs.None else OtxBlurs(this)

    private fun Map<String, String>.toColors(): Map<String, Color> = mapValues { (_, value) -> parseCssHex(value) }
}

/** The theme of the settings, for both color schemes of the system. */
@Serializable
internal data class ThemeSelection(
    /** Otherwise `light` shows in both. */
    val followsSystem: Boolean = true,
    val light: ResolvedTheme,
    val dark: ResolvedTheme? = null,
)

/** The colors Android derives from the wallpaper, as `materialTheme.js` expects them. */
@Serializable
internal data class WallpaperColors(val supported: Boolean, val palette: Map<String, Map<Int, String>>? = null)

@Serializable
private class ThemeInput(val wallpaper: WallpaperColors)

/** A theme to resolve. What is left out comes from the settings. */
@Serializable
data class ThemeRequest(
    /** A value of the base theme setting. */
    val baseTheme: String? = null,
    /** Which of its themes `system` and `dynamic` show. */
    val dark: Boolean = false,
    val mainColor: String? = null,
    val secColor: String? = null,
    val materialSeedColor: String? = null,
    val signalAccentColor: String? = null,
    /** A custom theme that is being edited, in the format of its exported file. It takes the place of [baseTheme]. */
    val customTheme: JsonObject? = null,
)

/**
 * The theme that shows. The core resolves its colors from the settings, and the
 * last ones are kept in a file, so the first frame of the next start has them.
 */
object Themes {
    private const val TAG = "OpenTubeXTheme"

    private class Selection(val followsSystem: Boolean, light: Lazy<OtxPalette>, dark: Lazy<OtxPalette>?) {
        val light by light
        val dark by dark ?: light
    }

    private var selection by mutableStateOf<Selection?>(null)
    /** What [selection] was made of. Only changes may replace it, as each one shows as a change of the theme. */
    private var resolved: ThemeSelection? = null
    private var previewed by mutableStateOf<OtxPalette?>(null)
    private val wallpaper = MutableStateFlow<WallpaperColors?>(null)
    private var file: File? = null
    private var started = false

    /** Whether the theme changes with the color scheme of the system. */
    val followsSystem: Boolean get() = selection?.followsSystem != false

    /** The backgrounds in both color schemes of the system, light and dark, which previews do not change. */
    internal val backgrounds: Pair<Color, Color>? get() = selection?.run { light.colors.background to dark.colors.background }

    /** The primary colors in both color schemes of the system, light and dark, which previews do not change. */
    internal val accents: Pair<Color, Color>? get() = selection?.run { light.colors.primary to dark.colors.primary }

    /** Whether a color is being picked, so changes show at once instead of as a reveal. */
    internal val isPreviewing: Boolean get() = previewed != null

    /** Reads the last theme, for the first frame. */
    internal fun restore(context: Context) {
        if (selection != null) return
        val application = context.applicationContext
        val saved = File(application.noBackupFilesDir, "native-ui-theme.json").also { file = it }
        val last = if (!saved.exists()) null else runCatching { decode(saved.readText()) }
            .onFailure { Log.w(TAG, "The saved theme is unreadable", it); saved.delete() }
            .getOrNull()
        show(last ?: readDefault(application))
    }

    /** The themes of an app without any settings, light and dark. */
    internal fun defaults(context: Context): Pair<OtxPalette, OtxPalette> =
        readDefault(context).run { light.toPalette() to (dark ?: light).toPalette() }

    private fun readDefault(context: Context): ThemeSelection =
        decode(context.resources.openRawResource(R.raw.default_theme).bufferedReader().use { it.readText() })

    /** Follows the theme settings for the life of the process. */
    internal fun start(context: Context) {
        if (started) return
        started = true
        updateWallpaper(context)
        Grayscale.start()
        Core.scope.launch {
            wallpaper.collectLatest { colors ->
                if (colors == null) return@collectLatest
                Core.slice<ThemeInput, ThemeSelection?>("theme", ThemeInput(colors)).collect { theme ->
                    if (theme == null || theme == resolved) return@collect
                    show(theme)
                    save(theme)
                }
            }
        }
    }

    /** Android tells about new wallpaper colors with a configuration change, or while the app was in the background. */
    internal fun updateWallpaper(context: Context) {
        wallpaper.value = readWallpaper(context)
    }

    fun palette(systemDark: Boolean): OtxPalette =
        previewed ?: selection?.run { if (followsSystem && systemDark) dark else light } ?: OtxPalette(OtxColors(systemDark, emptyMap()))

    /** The colors of any theme, such as for its preview in a list or while its colors are picked. */
    suspend fun resolve(request: ThemeRequest): OtxPalette = Core.call<ThemeRequest, ResolvedTheme>("theme.resolve", request).toPalette()

    /** Shows this theme until it is null again, without changing any setting. */
    fun preview(palette: OtxPalette?) {
        previewed = palette
    }

    private fun decode(text: String): ThemeSelection = Core.json.decodeFromString(text)

    private fun show(theme: ThemeSelection) {
        resolved = theme
        selection = Selection(theme.followsSystem, lazy { theme.light.toPalette() }, theme.dark?.let { lazy { it.toPalette() } })
    }

    private fun save(theme: ThemeSelection) {
        file?.replaceStartText(Core.json.encodeToString(theme))
    }

    private fun readWallpaper(context: Context): WallpaperColors {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return WallpaperColors(supported = false)
        val families = mapOf(
            "accent1" to android.R.color.system_accent1_0, "accent2" to android.R.color.system_accent2_0,
            "accent3" to android.R.color.system_accent3_0, "neutral1" to android.R.color.system_neutral1_0,
            "neutral2" to android.R.color.system_neutral2_0,
        )
        // The resources of a family have consecutive ids in this order.
        val tones = listOf(0, 10, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000)
        return WallpaperColors(
            supported = true,
            palette = families.mapValues { (_, first) ->
                tones.withIndex().associate { (index, tone) -> tone to "#%06x".format(Locale.ROOT, context.getColor(first + index) and 0xFFFFFF) }
            },
        )
    }
}
