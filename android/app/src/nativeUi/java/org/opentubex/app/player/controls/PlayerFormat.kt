package org.opentubex.app.player.controls

import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.roundToLong
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t

/** Whole seconds as `1:02:03`, like `formatDurationAsTimestamp` in src/renderer/helpers/durationFormat.js. [showsHours] writes them for short times too. */
fun formatTime(seconds: Double, showsDays: Boolean = Settings.get("showDaysInDurations", false), showsHours: Boolean = false): String {
    val total = if (seconds.isFinite()) abs(seconds).toLong() else 0L
    val days = if (showsDays) total / 86_400 else 0
    val hours = total / 3600 - days * 24
    val minutes = total / 60 % 60
    val sign = if (seconds <= -1) "-" else ""
    return sign + when {
        days > 0 -> String.format(Locale.ROOT, "%d:%02d:%02d:%02d", days, hours, minutes, total % 60)
        hours > 0 || showsHours -> String.format(Locale.ROOT, "%d:%02d:%02d", hours, minutes, total % 60)
        else -> String.format(Locale.ROOT, "%d:%02d", minutes, total % 60)
    }
}

/** With as many places of the milliseconds as it takes, like `formatAbRepeatTimestamp` in src/renderer/helpers/player/abRepeat.js. */
internal fun formatExactTime(seconds: Double): String {
    val total = (seconds * 1000).roundToLong()
    val rest = String.format(Locale.ROOT, "%02d.%03d", total / 1000 % 60, total % 1000).trimEnd('0').removeSuffix(".")
    val minutes = total / 60_000 % 60
    val hours = total / 3_600_000
    return if (hours > 0) String.format(Locale.ROOT, "%d:%02d:%s", hours, minutes, rest) else "$minutes:$rest"
}

/** A number without zeros at its end, such as `7.5`. */
internal fun formatSeconds(value: Double): String = ((value * 100).roundToInt() / 100.0).toString().removeSuffix(".0")

internal fun formatSpeed(speed: Float): String = "${formatSeconds(speed.toDouble())}x"

/** For the bar that offers some speeds at a tap, which can have names. */
internal fun quickSpeedLabel(option: QuickSpeed): String =
    option.name.trim().ifEmpty { if (option.speed < 0.99f) "${(option.speed * 100).roundToInt()}%" else if (abs(option.speed - 1f) < 0.005f) t("Video.Player.Normal") else formatSpeed(option.speed) }

internal fun formatZoom(zoom: Float): String = "${(zoom * 100).roundToInt()}%"
