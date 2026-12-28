package org.opentubex.app.design

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color

/**
 * The colors of a theme, by the names of src/renderer/themes.css without the
 * leading dashes. Those that components derive from them are named in
 * src/nativeCore/themeControls.css.
 */
@Immutable
class OtxColors(val isDark: Boolean, private val tokens: Map<String, Color>, val blurs: OtxBlurs = OtxBlurs.None) {
    /** A token some themes leave out falls back to [otherwise]. */
    fun token(name: String, otherwise: Color = Color.Unspecified): Color = tokens[name] ?: otherwise

    // The fallbacks only show when a theme is incomplete, so they need no more than the default themes' neutrals.
    val background = token("bg-color", if (isDark) Color(0xFF111111) else Color(0xFFF6F5F4))
    val card = token("card-bg-color", if (isDark) Color(0xFF1A1A1A) else Color.White)
    val cardInset = token("secondary-card-bg-color", card)
    /** The cards of the settings, through which the page's glow can show. */
    val section = token("settings-section-bg-color", card)
    val navigation = token("side-nav-color", card)
    val text = token("primary-text-color", if (isDark) Color(0xFFF2F2F2) else Color(0xFF1A1A1A))
    val textSecondary = token("secondary-text-color", if (isDark) Color(0xFFA3A3A3) else Color(0xFF4F4F4F))
    val textTertiary = token("tertiary-text-color", textSecondary)
    val title = token("title-color", text)
    /** The neutral fill of touched items, such as rows and plain icon buttons. */
    val pressed = token("side-nav-hover-color", cardInset)
    val onPressed = token("side-nav-hover-text-color", text)
    /** The neutral fill of selected navigation items and open menu buttons. */
    val active = token("side-nav-active-color", pressed)
    val onActive = token("side-nav-active-text-color", text)
    /** The tinted fill of selected chips and other enabled toggles. */
    val selected = token("selected-container-color", cardInset)
    val onSelected = token("on-selected-container-color", text)
    val border = token("border-color", textTertiary)
    val divider = token("divider-color", border)
    val subtleSurface = token("subtle-surface-color", cardInset)
    val primary = token("primary-color", if (isDark) Color(0xFFFF6E5B) else Color(0xFFBA0C06))
    val onPrimary = token("text-with-main-color", if (isDark) Color.Black else Color.White)
    val accent = token("accent-color", primary)
    /** On videos, where some themes need a lighter color than [primary]. */
    val played = token("seekbar-played-color", primary)
    val onAccent = token("text-with-accent-color", onPrimary)
    val link = token("link-color", accent)
    val searchBar = token("search-bar-color", cardInset)
    val destructive = token("destructive-color", Color(0xFFD32F2F))
    val onDestructive = token("destructive-text-color", Color.White)
    val errorText = token("error-text-color", destructive)
    val notice = token("notice-icon-color", text)
    val favorite = token("favorite-icon-color", accent)
    val thumbnailBadge = token("thumbnail-badge-bg-color", card.copy(alpha = 0.85f))
    val watchedOverlay = token("watched-thumbnail-overlay-color", background.copy(alpha = 0.7f))
    val focusContrast = token("focus-ring-contrast-color", if (isDark) Color.White else Color.Black)

    /** The same theme with some tokens replaced, as on a surface of its own. */
    fun with(changes: Map<String, Color>, isDark: Boolean = this.isDark, blurs: OtxBlurs = this.blurs): OtxColors =
        if (changes.isEmpty() && isDark == this.isDark && blurs === this.blurs) this else OtxColors(isDark, tokens + changes, blurs)
}

/** A theme as the interface draws it. */
@Immutable
class OtxPalette(
    val colors: OtxColors,
    /** On filled controls whose content must stay readable, see [ControlFillScope]. */
    val controlFill: OtxColors = colors,
    /** In panels over a fullscreen video, see [FullscreenDockTheme]. */
    val dock: OtxColors = colors,
    /** On filled controls in those panels. */
    val dockFill: OtxColors = dock,
    /** Whether the page and its cards show the Tally themes' background glow. */
    val glow: Boolean = false,
)

/** `#rrggbb` or `#rrggbbaa`. */
internal fun parseCssHex(value: String): Color {
    val digits = value.removePrefix("#").toLong(16)
    return if (value.length > 7) Color(((digits and 0xFF) shl 24) or (digits ushr 8)) else Color(0xFF000000 or digits)
}
