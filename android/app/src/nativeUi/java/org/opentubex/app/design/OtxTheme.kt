package org.opentubex.app.design

import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.LocalOverscrollFactory
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.text.selection.LocalTextSelectionColors
import androidx.compose.foundation.text.selection.TextSelectionColors
import androidx.compose.material.ripple.RippleAlpha
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalMinimumInteractiveComponentSize
import androidx.compose.material3.LocalRippleConfiguration
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ProvideTextStyle
import androidx.compose.material3.RippleConfiguration
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.createLifecycleAwareWindowRecomposer
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import org.opentubex.app.core.Settings
import org.opentubex.app.core.Translations
import org.opentubex.app.core.rememberSetting

private val UI_SCALE = 75..150
private val FONT_SIZE = 75..150
private val ROUNDNESS = 0..200
private val ANIMATION_SPEED = 25..200
private val DENSITIES = mapOf("compact" to 0.5f, "default" to 1f, "comfortable" to 1.5f)
private val RTL_LANGUAGES = setOf("ar", "fa", "he", "ur", "yi", "ku")

/**
 * Shows [content] in the app's theme, which follows the settings from then on.
 * Unlike with `setContent`, animations follow the animation speed and reduced
 * motion settings, also in dialogs and popups. The settings and translations have
 * to be restored before.
 */
fun ComponentActivity.setOtxContent(content: @Composable () -> Unit) {
    Themes.restore(this)
    Themes.start(this)
    SystemMotion.observe(this)
    Pointers.observe(this)
    Icons.select(this, IconPack.of(Settings.get("iconPack", IconPack.Material.id)))
    setContent(window.decorView.createLifecycleAwareWindowRecomposer(InterfaceMotion, lifecycle)) {
        RevealedTheme(content)
    }
}

/** The app's theme, sizes and text, from the settings. */
@Composable
fun OtxTheme(palette: OtxPalette = Themes.palette(isSystemInDarkTheme()), content: @Composable () -> Unit) {
    val context = LocalContext.current
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { Themes.updateWallpaper(context) }
    val configuration = LocalConfiguration.current
    LaunchedEffect(configuration) { Themes.updateWallpaper(context) }
    SystemBars(palette.colors)
    GrayscaleWindow()

    val reducedMotion by rememberSetting("reducedMotion", "system")
    val reduced = reducedMotion == "on" || (reducedMotion != "off" && SystemMotion.isReduced)
    val speed = Appearance.percent("animationSpeed", ANIMATION_SPEED)
    SideEffect { InterfaceMotion.update(speed, reduced) }

    // Read here, as a read within the effect would not run it again.
    val icons = rememberSetting("iconPack", IconPack.Material.id).value
    SideEffect { Icons.select(context, IconPack.of(icons)) }
    val font by rememberSetting("appFont", OtxFonts.DEFAULT)
    val density by rememberSetting("uiDensity", "default")
    val roundness = Appearance.percent("uiRoundness", ROUNDNESS) / 100f
    val type = remember(font) { OtxType(OtxFonts.family(font)) }
    val language = Translations.catalog.locale.substringBefore('-')

    ScaledInterface {
        CompositionLocalProvider(
            LocalReducedMotion provides reduced,
            LocalOtxDensity provides (DENSITIES[density] ?: 1f),
            LocalOtxShapes provides remember(roundness) { OtxShapes(roundness) },
            LocalOtxType provides type,
            LocalLayoutDirection provides if (language in RTL_LANGUAGES) LayoutDirection.Rtl else LayoutDirection.Ltr,
            // Pages stop at their ends, as in the WebView interface.
            LocalOverscrollFactory provides null,
        ) {
            PaletteTheme(palette, content)
        }
    }
}

private val RINGED_RIPPLE = RingedRipple(null)
/** As Material's, but what a remote or keyboard is on stands out across a room too. */
private val RIPPLE = RippleConfiguration(rippleAlpha = RippleAlpha(draggedAlpha = 0.16f, focusedAlpha = 0.24f, hoveredAlpha = 0.08f, pressedAlpha = 0.1f))

/** The colors of another theme than the app's, such as in a preview of it. Sizes and text stay the same. */
@Composable
fun PaletteTheme(palette: OtxPalette, content: @Composable () -> Unit) {
    val colors = palette.colors
    val type = Otx.type
    MaterialTheme(
        colorScheme = remember(colors) { colors.toMaterial() },
        typography = remember(type) { type.toMaterial() },
    ) {
        CompositionLocalProvider(
            LocalOtxPalette provides palette,
            LocalOtxColors provides colors,
            LocalContentColor provides colors.text,
            LocalRippleConfiguration provides RIPPLE,
            LocalIndication provides RINGED_RIPPLE,
            LocalTextSelectionColors provides remember(colors) {
                TextSelectionColors(
                    handleColor = colors.primary,
                    // Compose draws the selection behind the text without recoloring it, so it stays translucent.
                    backgroundColor = colors.token("selection-background-color", colors.primary).copy(alpha = 0.4f),
                )
            },
        ) {
            ProvideTextStyle(type.body, content)
        }
    }
}

/** Applies the interface scale and font size settings, and measures the window with them. */
@Composable
private fun ScaledInterface(content: @Composable () -> Unit) {
    val system = LocalDensity.current
    val scale = Appearance.percent("uiScale", UI_SCALE) / 100f
    val fontSize = Appearance.percent("fontSize", FONT_SIZE) / 100f
    val layoutMode by rememberSetting("capacitorLayoutMode", "auto")
    val density = remember(system.density, system.fontScale, scale, fontSize) {
        Density(system.density * scale, system.fontScale * fontSize)
    }
    val size = LocalWindowInfo.current.containerSize
    val window = remember(size, density, scale, layoutMode) {
        with(density) { OtxWindow(size.width.toDp(), size.height.toDp(), maxOf(48.dp, 48.dp / scale), layoutMode) }
    }
    CompositionLocalProvider(
        LocalDensity provides density,
        LocalOtxWindow provides window,
        LocalMinimumInteractiveComponentSize provides window.touchTarget,
        content = content,
    )
}

/** For the few Material components that the interface uses, and text without a style of its own. */
private fun OtxColors.toMaterial(): ColorScheme = (if (isDark) darkColorScheme() else lightColorScheme()).copy(
    primary = primary,
    onPrimary = onPrimary,
    primaryContainer = selected,
    onPrimaryContainer = onSelected,
    secondary = accent,
    onSecondary = onAccent,
    secondaryContainer = active,
    onSecondaryContainer = onActive,
    tertiary = accent,
    onTertiary = onAccent,
    background = background,
    onBackground = text,
    surface = card,
    onSurface = text,
    surfaceVariant = cardInset,
    onSurfaceVariant = textSecondary,
    surfaceTint = primary,
    surfaceDim = background,
    surfaceBright = card,
    surfaceContainerLowest = navigation,
    surfaceContainerLow = card,
    surfaceContainer = cardInset,
    surfaceContainerHigh = searchBar,
    surfaceContainerHighest = searchBar,
    outline = textSecondary,
    outlineVariant = divider,
    error = destructive,
    onError = onDestructive,
    errorContainer = token("status-error-container", card),
    onErrorContainer = errorText,
    inverseSurface = text,
    inverseOnSurface = background,
    inversePrimary = primary,
    scrim = androidx.compose.ui.graphics.Color.Black,
)

private fun OtxType.toMaterial() = Typography(
    displayLarge = pageTitle,
    displayMedium = pageTitle,
    displaySmall = pageTitle,
    headlineLarge = pageTitle,
    headlineMedium = dialogTitle,
    headlineSmall = sectionTitle,
    titleLarge = sheetTitle,
    titleMedium = rowTitle,
    titleSmall = label,
    bodyLarge = body,
    bodyMedium = supporting,
    bodySmall = caption,
    labelLarge = label,
    labelMedium = captionStrong,
    labelSmall = captionStrong,
)
