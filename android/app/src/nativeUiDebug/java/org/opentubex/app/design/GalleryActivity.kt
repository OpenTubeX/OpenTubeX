package org.opentubex.app.design

import android.os.Bundle
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.Settings
import org.opentubex.app.core.Translations

/**
 * Every control of the interface in both default themes, for a look at them
 * without the rest of the app. Only debug builds have it, so its own text is not
 * translated. `--es theme light` or `dark` shows one theme over the whole window,
 * `app` that of the app's settings, and `--es section Buttons` starts at a section.
 *
 *     adb shell am start -n org.opentubex.app.dev/org.opentubex.app.design.GalleryActivity --es theme dark
 */
class GalleryActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        Settings.restore(this)
        Translations.restore(this)
        val (light, dark) = Themes.defaults(this)
        val only = intent.getStringExtra("theme")
        val section = intent.getStringExtra("section")
        setOtxContent { Gallery(light, dark, only, section) }
    }
}

@Composable
private fun Gallery(light: OtxPalette, dark: OtxPalette, only: String?, section: String?) {
    val wide = Otx.window.width >= 720.dp
    var shown by rememberSaveable { mutableStateOf(only ?: "dark") }
    if (wide && only == null) {
        Row {
            Box(Modifier.weight(1f)) { GalleryPage(light, section) }
            Box(Modifier.weight(1f)) { GalleryPage(dark, section) }
        }
    } else {
        GalleryPage(if (shown == "light") light else if (shown == "dark") dark else LocalOtxPalette.current, section) {
            FtSegmentedTabs(listOf(Tab("light", "Light", "sun"), Tab("dark", "Dark", "moon"), Tab("app", "App", "gear")), shown, { shown = it })
        }
    }
}

@Composable
private fun GalleryPage(palette: OtxPalette, section: String?, header: @Composable () -> Unit = {}) = PaletteTheme(palette) {
    PageBackground {
        val start = gallerySections.indexOfFirst { it.first == section }
        val list = rememberLazyListState(if (start < 0) 0 else start + 1)
        LazyColumn(
            Modifier.fillMaxSize().systemBarsPadding().ftScrollbar(list), list,
            PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(24.dp),
        ) {
            item { header() }
            items(gallerySections, { it.first }) { (title, content) ->
                Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
                    Text(title, Modifier.padding(top = 8.dp), style = Otx.type.sectionTitle)
                    content()
                }
            }
        }
    }
}
