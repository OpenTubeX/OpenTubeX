package org.opentubex.app.design

import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateMapOf
import org.opentubex.app.core.rememberSetting

/** Appearance settings with a slider, which shows its value while it is dragged and saves it once it is released. */
object Appearance {
    private val previews = mutableStateMapOf<String, Int>()

    /** Shows [value] for a setting such as `uiRoundness` until it is null again. */
    fun preview(id: String, value: Int?) {
        if (value == null) previews.remove(id) else previews[id] = value
    }

    @Composable
    internal fun number(id: String, default: Int, range: IntRange): Int {
        val saved = rememberSetting(id, default)
        return (previews[id] ?: saved.value).coerceIn(range)
    }

    @Composable
    internal fun percent(id: String, range: IntRange): Int = number(id, 100, range)
}
