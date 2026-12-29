package org.opentubex.app.design

import android.content.Context
import android.graphics.Typeface
import android.graphics.fonts.Font as SystemFont
import android.graphics.fonts.FontFamily as SystemFontFamily
import android.graphics.fonts.FontStyle as SystemFontStyle
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.AndroidFont
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontLoadingStrategy
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.intl.LocaleList
import androidx.compose.ui.text.style.Hyphens
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextMotion
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import org.opentubex.app.R
import org.opentubex.app.SettingsSystem
import org.opentubex.app.core.Translations
import org.opentubex.app.core.rememberSetting

/** The text styles of the interface. Their sizes follow the font size setting. */
@Immutable
class OtxType(val family: FontFamily = FontFamily.Default) {
    private fun style(size: Float, lineHeight: Float, weight: Int = 400, spacing: Float = 0f) = TextStyle(
        fontFamily = family,
        fontSize = size.sp,
        lineHeight = lineHeight.sp,
        fontWeight = FontWeight(weight),
        letterSpacing = spacing.em,
        // Lines center their text like those of the WebView interface.
        platformStyle = PlatformTextStyle(includeFontPadding = false),
        lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
        // Letters keep their exact widths instead of whole pixels, as in the WebView interface, so that lines break at the same words.
        textMotion = TextMotion.Animated,
    )

    val pageTitle = style(24f, 29f, 700, -0.01f)
    val dialogTitle = style(24f, 29f, 700, -0.01f)
    val sectionTitle = style(22f, 28f, 650, -0.01f)
    val sheetTitle = style(20f, 26f, 600, -0.01f)
    /** The one or two sentences of an empty or failed page. */
    val statusTitle = style(18f, 25f, 500, -0.01f)
    /** The header of a full or docked sheet. */
    val panelTitle = style(17.6f, 23f, 700)
    val rowTitle = style(16f, 24f, 600)
    val body = style(16f, 24f)
    /** Text whose lines are only as high as the font asks for, as most of the WebView interface's. */
    val plain = style(16f, 20.5f)
    val plainSmall = style(14f, 18f)
    /** One line in a field or menu. */
    val field = style(16f, 20f)
    val label = style(14f, 20f, 500)
    val supporting = style(14f, 20f)
    val caption = style(12f, 16f)
    val captionStrong = style(12f, 15f, 500)
}

/** For titles, names and comments that people wrote, which take their direction from their own language. */
fun TextStyle.userText(): TextStyle = copy(textDirection = TextDirection.Content)

/** Breaks long words where controls leave little room, by the rules of the interface's language. */
@Composable
internal fun TextStyle.hyphenated(): TextStyle {
    val locale = Translations.catalog.locale
    return remember(this, locale) { copy(hyphens = Hyphens.Auto, lineBreak = LineBreak.Paragraph, localeList = LocaleList(locale)) }
}

/** How links in a text look, by the link underline setting. Its default underlines them under a mouse, so never on a touch screen. */
@Composable
fun linkStyles(): TextLinkStyles {
    val underlined by rememberSetting("linkUnderline", "hover")
    val rest = SpanStyle(Otx.colors.link, textDecoration = if (underlined == "always") TextDecoration.Underline else TextDecoration.None)
    val touched = if (underlined == "never") rest else rest.copy(textDecoration = TextDecoration.Underline)
    return TextLinkStyles(rest, focusedStyle = touched, hoveredStyle = touched, pressedStyle = rest.copy(background = Otx.colors.link.copy(alpha = 0.12f)))
}

/** How a text that is a link as a whole looks, by the same setting. */
@Composable
fun linkDecoration(): TextDecoration {
    val underlined by rememberSetting("linkUnderline", "hover")
    return if (underlined == "always") TextDecoration.Underline else TextDecoration.None
}

/** Digits of equal width, for values that change in place. */
fun TextStyle.tabular(): TextStyle = copy(fontFeatureSettings = "tnum")

/** The families of the font setting, by its values in src/renderer/helpers/appFont.js. */
object OtxFonts {
    // The weights that the interface uses, and those that Bold Text turns them into.
    private val WEIGHTS = listOf(400, 500, 600, 650, 700, 800, 900)

    private val added by lazy(SettingsSystem::fontWeightAdjustment)

    private fun variable(resource: Int) = FontFamily(
        WEIGHTS.map { weight ->
            val shown = (weight + added).coerceAtMost(900)
            if (Build.VERSION.SDK_INT >= 29) VariableFont(resource, FontWeight(weight), shown)
            else Font(resource, FontWeight(weight), variationSettings = FontVariation.Settings(FontVariation.weight(shown)))
        },
    )

    private val families: Map<String, Lazy<FontFamily>> = mapOf(
        "Geist Variable" to lazy { variable(R.font.geist) },
        "Roboto" to lazy { FontFamily(Font(R.font.roboto)) },
        "Figtree Variable" to lazy { variable(R.font.figtree) },
        "Source Sans 3 Variable" to lazy { variable(R.font.source_sans_3) },
        "IBM Plex Sans Variable" to lazy { variable(R.font.ibm_plex_sans) },
        "Inter Variable" to lazy { variable(R.font.inter) },
        "Manrope Variable" to lazy { variable(R.font.manrope) },
        "Plus Jakarta Sans Variable" to lazy { variable(R.font.plus_jakarta_sans) },
        "Google Sans Variable" to lazy { variable(R.font.google_sans) },
        "Libron" to lazy {
            FontFamily(
                Font(R.font.libron),
                Font(R.font.libron_italic, style = FontStyle.Italic),
                Font(R.font.libron_bold, FontWeight.Bold),
                Font(R.font.libron_bold_italic, FontWeight.Bold, FontStyle.Italic),
            )
        },
        "system" to lazy { FontFamily.Default },
    )

    const val DEFAULT = "Geist Variable"

    /** In the order of the font setting's list. */
    val bundled: List<String> = families.keys.filter { it != "system" }

    /** Other names are fonts installed on a computer the setting synced from, which shows as the system's font here. */
    fun family(setting: String): FontFamily = (families[setting.trim()] ?: families.getValue("system")).value
}

/**
 * One weight of a variable font. Compose's own fonts leave the system at the regular weight, in which it then also
 * draws the scripts that the font lacks, such as Arabic and Japanese.
 *
 * @param shown the weight it has, which the system's Bold Text raises above the [weight] that asks for it
 */
@RequiresApi(29)
private data class VariableFont(val resource: Int, override val weight: FontWeight, val shown: Int) :
    AndroidFont(FontLoadingStrategy.Blocking, Loader, FontVariation.Settings()) {
    override val style get() = FontStyle.Normal

    private object Loader : AndroidFont.TypefaceLoader {
        override fun loadBlocking(context: Context, font: AndroidFont): Typeface {
            val (resource, _, shown) = font as VariableFont
            val file = SystemFont.Builder(context.resources, resource).setWeight(shown).setFontVariationSettings("'wght' $shown").build()
            return Typeface.CustomFallbackBuilder(SystemFontFamily.Builder(file).build())
                .setStyle(SystemFontStyle(shown, SystemFontStyle.FONT_SLANT_UPRIGHT))
                .setSystemFallback("sans-serif")
                .build()
        }

        override suspend fun awaitLoad(context: Context, font: AndroidFont) = loadBlocking(context, font)
    }
}
