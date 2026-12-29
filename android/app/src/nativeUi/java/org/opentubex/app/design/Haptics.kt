package org.opentubex.app.design

import android.content.Context
import android.media.AudioAttributes
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalView
import org.opentubex.app.core.Settings

/**
 * The light tap that confirms a hold, a step of a drag, or a gesture that took
 * effect. Normal taps give none. It follows the haptic feedback settings.
 */
class Haptics internal constructor(private val view: View) {
    fun tap() {
        if (!Settings.get("hapticFeedback", true)) return
        if (Settings.get("hapticFeedbackIgnoresSystemSetting", false)) vibrate(view.context)
        else view.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
    }

    // Android applies its touch feedback setting to short vibrations without a
    // usage, so this one counts as media and follows that setting instead.
    private fun vibrate(context: Context) {
        val vibrator = context.getSystemService(Vibrator::class.java) ?: return
        val effect = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK)
        } else {
            VibrationEffect.createOneShot(20, VibrationEffect.DEFAULT_AMPLITUDE)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            vibrator.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_MEDIA))
        } else {
            @Suppress("DEPRECATION")
            vibrator.vibrate(effect, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).build())
        }
    }
}

@Composable
fun rememberHaptics(): Haptics {
    val view = LocalView.current
    return remember(view) { Haptics(view) }
}
