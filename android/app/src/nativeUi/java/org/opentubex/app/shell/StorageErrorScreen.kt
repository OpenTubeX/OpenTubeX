package org.opentubex.app.shell

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.core.t
import org.opentubex.app.design.BarLevel
import org.opentubex.app.design.BehindSystemBars
import org.opentubex.app.design.Otx
import org.opentubex.app.design.SelectionContainer
import org.opentubex.app.design.lineWidth
import org.opentubex.app.shell.ui.PressSurface
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellType
import org.opentubex.app.shell.ui.roundness

/** Replaces the whole app when the library could not be read, so that nothing looks empty or gets overwritten. */
@Composable
internal fun StorageErrorScreen(details: String, onRetry: () -> Unit) {
    var showsDetails by rememberSaveable { mutableStateOf(false) }
    val style = ShellType.body
    BehindSystemBars(BarLevel.StorageError, Otx.colors.background, Otx.colors.background)
    Box(Modifier.fillMaxSize().background(Otx.colors.background).pointerInput(Unit) {}.windowInsetsPadding(WindowInsets.safeDrawing).padding(24.dp), Alignment.Center) {
        Column(Modifier.verticalScroll(rememberScrollState()).widthIn(max = 512.dp)) {
            Text(t("Storage Startup Error.Title"), Modifier.semantics { heading() }, style = Otx.type.dialogTitle.copy(fontSize = 28.sp, lineHeight = 42.sp))
            Text(t("Storage Startup Error.Message"), Modifier.padding(top = 18.dp, bottom = 24.dp), style = style)
            PressSurface(onRetry, Modifier.border(lineWidth(1.dp), Otx.colors.text, RoundedCornerShape(24.dp * roundness()))) {
                Row(Modifier.heightIn(min = 48.dp).padding(horizontal = 24.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                    ShellIcon("arrows-rotate", size = 19.2.dp)
                    Text(t("Storage Startup Error.Retry"), style = style)
                }
            }
            if (details.isNotEmpty()) {
                PressSurface({ showsDetails = !showsDetails }, Modifier.padding(top = 12.dp).alpha(0.8f), radius = 8.dp) {
                    Row(Modifier.heightIn(min = 48.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
                        ShellIcon(if (showsDetails) "angle-down" else "angle-right", size = 16.dp)
                        Text(t("Storage Startup Error.Details"), style = style)
                    }
                }
                if (showsDetails) SelectionContainer { Text(details, Modifier.alpha(0.8f), style = ShellType.style(14, 21), fontFamily = FontFamily.Monospace) }
            }
        }
    }
}
