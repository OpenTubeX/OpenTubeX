package org.opentubex.app.design

import androidx.compose.ui.graphics.Color
import kotlin.math.abs
import kotlin.math.roundToInt

/** A color as the color picker edits it. Hue is 0 to 360, the others are 0 to 1. */
internal data class Hsv(val hue: Float, val saturation: Float, val value: Float, val alpha: Float = 1f) {
    fun toColor(): Color {
        val chroma = value * saturation
        val section = hue / 60
        val second = chroma * (1 - abs(section % 2 - 1))
        val least = value - chroma
        val (red, green, blue) = when {
            section < 1 -> Triple(chroma, second, 0f)
            section < 2 -> Triple(second, chroma, 0f)
            section < 3 -> Triple(0f, chroma, second)
            section < 4 -> Triple(0f, second, chroma)
            section < 5 -> Triple(second, 0f, chroma)
            else -> Triple(chroma, 0f, second)
        }
        return Color((red + least).coerceIn(0f, 1f), (green + least).coerceIn(0f, 1f), (blue + least).coerceIn(0f, 1f), alpha)
    }

    companion object {
        /** Grays have no hue of their own and keep [hueOfGray], so that a picker does not jump to red. */
        fun of(color: Color, hueOfGray: Float = 0f): Hsv {
            val most = maxOf(color.red, color.green, color.blue)
            val range = most - minOf(color.red, color.green, color.blue)
            val hue = when {
                range == 0f -> hueOfGray
                most == color.red -> 60 * (((color.green - color.blue) / range) % 6)
                most == color.green -> 60 * ((color.blue - color.red) / range + 2)
                else -> 60 * ((color.red - color.green) / range + 4)
            }
            return Hsv((hue + 360) % 360, if (most == 0f) 0f else range / most, most, color.alpha)
        }
    }
}

/** Reads `#rgb`, `#rgba`, `#rrggbb` and `#rrggbbaa`, also without the `#`. */
fun parseHexColor(text: String): Color? {
    val digits = text.trim().removePrefix("#")
    if (digits.any { it.digitToIntOrNull(16) == null }) return null
    return when (digits.length) {
        3, 4 -> parseCssHex("#" + digits.map { "$it$it" }.joinToString(""))
        6, 8 -> parseCssHex("#$digits")
        else -> null
    }
}

/** `#rrggbb`, or `#rrggbbaa` for a translucent color, as the settings keep colors. */
fun Color.toHex(): String {
    fun byte(value: Float) = (value * 255).roundToInt().toString(16).padStart(2, '0')
    return "#" + byte(red) + byte(green) + byte(blue) + if (alpha < 1f) byte(alpha) else ""
}
