package org.opentubex.app.shell.pages

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import org.opentubex.app.BuildConfig
import org.opentubex.app.design.Otx
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellType

/** Stands for a route without a screen. Release builds have a screen for every route, so its text is for developers only. */
@Composable
internal fun UnavailablePage(route: Route) {
    Column(Modifier.fillMaxSize().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically)) {
        ShellIcon("circle-exclamation", size = 48.dp, tint = Otx.colors.textSecondary)
        if (BuildConfig.DEBUG) {
            Text("This page is not available yet", style = ShellType.title, textAlign = TextAlign.Center)
            Text(route.fullPath, style = ShellType.supporting, color = Otx.colors.textSecondary, textAlign = TextAlign.Center)
        }
    }
}
