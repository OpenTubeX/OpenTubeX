package org.opentubex.app.design

import android.graphics.ColorMatrix as PlatformColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Paint
import android.view.View
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.platform.LocalView
import kotlinx.coroutines.launch
import org.opentubex.app.core.Core

/** What the grayscale setting drains of color right now. */
object Grayscale {
    private var scope by mutableStateOf("off")
    private val filter = ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(0f) })

    /** Everything, including dialogs. Videos drawn into a surface of their own need a filter there. */
    val coversApp: Boolean get() = scope == "app"

    /**
     * For pictures and videos while only content is gray. Profile pictures and
     * other images that belong to the interface keep their colors.
     */
    fun contentFilter(isDownloaded: Boolean = false): ColorFilter? =
        if (scope == "content" || (scope == "notDownloaded" && !isDownloaded)) filter else null

    internal fun start() {
        Core.scope.launch { Core.slice<String>("theme.grayscale").collect { scope = it } }
    }
}

/** Grays the window that this is in. Every dialog and popup is a window of its own. */
@Composable
internal fun GrayscaleWindow() {
    val view = LocalView.current
    val gray = Grayscale.coversApp
    DisposableEffect(view, gray) {
        val root = view.rootView
        if (gray) {
            val paint = Paint().apply { colorFilter = ColorMatrixColorFilter(PlatformColorMatrix().apply { setSaturation(0f) }) }
            root.setLayerType(View.LAYER_TYPE_HARDWARE, paint)
        }
        onDispose { if (gray) root.setLayerType(View.LAYER_TYPE_NONE, null) }
    }
}
