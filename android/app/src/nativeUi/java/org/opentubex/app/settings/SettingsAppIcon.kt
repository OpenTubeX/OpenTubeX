package org.opentubex.app.settings

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.AdaptiveIconDrawable
import android.graphics.drawable.Drawable
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.Image
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.calculateStartPadding
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.graphics.drawable.toBitmap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.opentubex.app.SettingsSystem
import org.opentubex.app.core.t
import org.opentubex.app.design.*
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.lineWidth
import org.opentubex.app.shell.PromptButton

private val ICON_SIZE = 64.dp
private val ICON_RADIUS = 14.4.dp
private val TILE_WIDTH = 112.dp
private val GAP = 12.dp

/** The icon that the launcher shows. */
@Composable
internal fun AppIconPage() {
    val scope = LocalSettingsScope.current
    val context = LocalContext.current
    val activity = LocalActivity.current
    val pixels = with(LocalDensity.current) { ICON_SIZE.roundToPx() }
    val presets = SettingsTree.loaded?.row("appIconPreset")?.options.orEmpty()
    // The launcher of a removed preset shows the default icon.
    fun current() = runCatching { SettingsSystem.appIcon(context) }.getOrNull()
        ?.let { name -> if (presets.any { it.value.text == name }) name else "default" }
    var selected by remember { mutableStateOf(current()) }
    var failed by remember { mutableStateOf(selected == null) }
    val icons by produceState<Map<String, ImageBitmap>>(emptyMap()) {
        value = withContext(Dispatchers.IO) {
            runCatching { SettingsSystem.appIcons(context).mapValues { (_, icon) -> icon.unmasked(pixels) } }.getOrDefault(emptyMap())
        }
    }

    fun select(name: String) {
        if (activity == null || name == selected) return
        failed = runCatching { SettingsSystem.selectAppIcon(activity, name) }.isFailure
        // A failed change can still have taken effect in part.
        selected = current()
        if (failed) return
        scope.overlays.prompt(
            title = t("App Icon.Title"),
            message = "${t("App Icon.Saved Message")}\n\n${t("Settings.The app needs to restart for changes to take effect. Restart and apply change?")}",
            buttons = listOf(
                PromptButton(t("App Icon.Restart"), "arrows-rotate", primary = true) { SettingsSystem.restart(activity) },
                PromptButton(t("Dismiss"), "xmark"),
            ),
        )
    }
    val padding = pagePadding(20.dp, 20.dp)
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val width = maxWidth - padding.calculateStartPadding(LocalLayoutDirection.current) * 2
        val columns = ((width + GAP) / (TILE_WIDTH + GAP)).toInt().coerceAtLeast(1)
        val list = rememberLazyListState()
        LazyColumn(Modifier.fillMaxSize().ftScrollbar(list), list, contentPadding = padding, verticalArrangement = Arrangement.spacedBy(GAP)) {
            if (failed) item("error") {
                Text(t("App Icon.Error"), Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive }, Otx.colors.errorText, textAlign = TextAlign.Center, style = Otx.type.body)
            }
            // Rows instead of a grid, as the tiles of a row are as high as the highest one.
            items(presets.chunked(columns), { it.first().value.text }) { row ->
                Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), Arrangement.spacedBy(GAP)) {
                    for (preset in row) {
                        val name = preset.value.text
                        IconTile(icons[name], preset.name(), name == selected, Modifier.weight(1f).fillMaxHeight()) { select(name) }
                    }
                    repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

/** The whole icon, without the shape that this launcher gives its icons. */
private fun Drawable.unmasked(size: Int): ImageBitmap {
    if (this !is AdaptiveIconDrawable) return toBitmap(size, size).asImageBitmap()
    val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    for (layer in listOfNotNull(background, foreground)) {
        layer.setBounds(0, 0, size, size)
        layer.draw(canvas)
    }
    return bitmap.asImageBitmap()
}

@Composable
private fun IconTile(icon: ImageBitmap?, name: String, isSelected: Boolean, modifier: Modifier, onSelect: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val rest = if (isSelected) colors.primary.copy(alpha = 0.16f).compositeOver(colors.card) else Color.Transparent
    val held = if (isSelected) colors.primary.copy(alpha = 0.26f).compositeOver(colors.card) else colors.cardInset
    val radius = 12.dp * Otx.shapes.roundness
    Column(
        modifier
            .border(lineWidth(2.dp), if (isSelected) colors.primary else colors.cardInset, Otx.shapes.medium)
            .pressSurface(interactions, PressStyle(rest, held, held, radius, focus = colors.primary, focusContrast = colors.focusContrast), isSelected)
            .selectable(isSelected, interactions, null, role = Role.RadioButton, onClick = onSelect)
            .padding(start = 10.dp, top = 13.5.dp, end = 10.dp, bottom = 16.dp),
        Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally,
    ) {
        if (icon == null) Box(Modifier.size(ICON_SIZE).shimmer(Otx.shapes.large)) else Image(icon, null, Modifier.size(ICON_SIZE).clip(RoundedCornerShape(ICON_RADIUS)))
        Text(name, Modifier.weight(1f), textAlign = TextAlign.Center, style = Otx.type.plain)
        FtRadioMark(isSelected, interactions)
    }
}
