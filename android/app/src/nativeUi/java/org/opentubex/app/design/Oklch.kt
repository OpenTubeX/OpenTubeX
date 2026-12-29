package org.opentubex.app.design

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cbrt
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.pow
import kotlin.math.sign
import kotlin.math.sin

/**
 * A color by its lightness (0 to 1), chroma and hue in degrees, as CSS's
 * `oklch()`. The core resolves everything a theme needs, so this is only for
 * colors that come from elsewhere, such as a color someone picked.
 */
internal class Oklch(val lightness: Float, val chroma: Float, val hue: Float) {
    /** Channels outside of sRGB are cut off, as browsers do for computed colors. */
    fun toColor(alpha: Float = 1f): Color {
        val angle = hue * PI / 180
        val a = chroma * cos(angle)
        val b = chroma * sin(angle)
        val l = (lightness + 0.3963377774 * a + 0.2158037573 * b).pow(3)
        val m = (lightness - 0.1055613458 * a - 0.0638541728 * b).pow(3)
        val s = (lightness - 0.0894841775 * a - 1.2914855480 * b).pow(3)
        return Color(
            encode(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
            encode(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
            encode(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s),
            alpha,
        )
    }

    companion object {
        fun of(color: Color): Oklch {
            val red = decode(color.red)
            val green = decode(color.green)
            val blue = decode(color.blue)
            val l = cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue)
            val m = cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue)
            val s = cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue)
            val a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s
            val b = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
            return Oklch(
                (0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s).toFloat(),
                hypot(a, b).toFloat(),
                (atan2(b, a) * 180 / PI).toFloat(),
            )
        }

        private fun decode(value: Float): Double = if (value <= 0.04045f) value / 12.92 else ((value + 0.055) / 1.055).pow(2.4)

        private fun encode(value: Double): Float {
            val size = abs(value)
            val encoded = if (size <= 0.0031308) 12.92 * size else 1.055 * size.pow(1 / 2.4) - 0.055
            return (encoded * sign(value)).coerceIn(0.0, 1.0).toFloat()
        }
    }
}

/** This color at the lightness of the themes' tints, mixed into [surface]. */
internal fun Color.asTint(amount: Float, surface: Color): Color {
    val color = Oklch.of(this)
    return Oklch(0.6f, color.chroma, color.hue).toColor(amount).compositeOver(surface)
}

/** Black or white, whichever is readable on this color. */
fun Color.readableText(): Color = if (isBright()) Color.Black else Color.White

/** The icon and shape of something that is told apart by its hue, such as a category of the settings. */
fun OtxColors.hueContainer(hue: Float): ButtonColor =
    if (isDark) ButtonColor(Oklch(0.36f, 0.07f, hue).toColor(), Oklch(0.88f, 0.09f, hue).toColor())
    else ButtonColor(Oklch(0.91f, 0.06f, hue).toColor(), Oklch(0.46f, 0.15f, hue).toColor())
