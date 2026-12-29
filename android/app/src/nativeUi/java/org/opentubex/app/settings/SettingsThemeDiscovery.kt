package org.opentubex.app.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.selection.selectable
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.*
import org.opentubex.app.items.LinkTarget
import org.opentubex.app.items.RetryButton
import org.opentubex.app.items.cards.pressLink

@Serializable
private class PageInput(val page: Int)

@Serializable
private class SharedPage(val ids: List<String>, val hasMore: Boolean)

@Serializable
private data class IdsInput(val ids: List<String>)

@Serializable
private class SharedId(val id: String)

@Immutable
@Serializable
private class SharedTheme(
    val id: String,
    val title: String,
    val author: String? = null,
    val description: String? = null,
    val url: String,
    val screenshots: List<String> = emptyList(),
    val state: String,
)

@Stable
private class Discovery(private val scope: CoroutineScope) {
    val ids = mutableStateListOf<String>()
    var isLoading by mutableStateOf(false)
        private set
    var failed by mutableStateOf(false)
        private set
    var hasMore by mutableStateOf(false)
        private set
    private var page = 0
    private var restarts = true
    private var work: Job? = null

    fun load(restart: Boolean) {
        if (isLoading && !restart) return
        work?.cancel()
        restarts = restart
        isLoading = true
        failed = false
        work = scope.launch {
            val next = if (restart) 1 else page + 1
            try {
                val found = Core.call<PageInput, SharedPage>("settings.loadSharedThemes", PageInput(next))
                if (restart) ids.clear()
                ids += found.ids.filterNot(ids::contains)
                hasMore = found.hasMore
                page = next
            } catch (error: CoreException) {
                failed = true
            }
            isLoading = false
        }
    }

    /** Repeats the load that failed. */
    fun retry() = load(restarts)
}

/** Themes that others shared in the project's discussions. They load when this page opens. */
@Composable
internal fun ThemeDiscoveryPage() {
    val scope = rememberCoroutineScope()
    val discovery = remember { Discovery(scope) }
    val themes = rememberSlice<IdsInput, List<SharedTheme>>("settings.sharedThemes", IdsInput(discovery.ids.toList())).value.orEmpty()
    val loadsAutomatically by rememberSetting("generalAutoLoadMorePaginatedItemsEnabled", true)
    val list = rememberLazyGridState()
    LaunchedEffect(Unit) { discovery.load(restart = true) }
    LaunchedEffect(loadsAutomatically) {
        if (!loadsAutomatically) return@LaunchedEffect
        snapshotFlow { !discovery.isLoading && !discovery.failed && discovery.hasMore && (list.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0) >= list.layoutInfo.totalItemsCount - 2 }
            .distinctUntilChanged().filter { it }.collect { discovery.load(restart = false) }
    }
    var viewing by remember { mutableStateOf<Pair<SharedTheme, Int>?>(null) }
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.align(Alignment.End).padding(12.dp)) {
            FtIconButton("arrows-rotate", t("Theme Discovery.Refresh"), { discovery.load(restart = true) }, variant = IconButtonVariant.Base, enabled = !discovery.isLoading)
        }
        LazyVerticalGrid(
            GridCells.Adaptive(340.dp), Modifier.weight(1f), list, pagePadding(16.dp, 4.dp),
            horizontalArrangement = Arrangement.spacedBy(20.dp), verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            fun full(key: String, content: @Composable () -> Unit) = item(key, { GridItemSpan(maxLineSpan) }, key) { Box(Modifier.fillMaxWidth(), Alignment.Center) { content() } }
            items(themes, { it.id }, contentType = { "theme" }) { theme -> SharedThemeCard(theme) { viewing = theme to it } }
            if (discovery.failed) {
                full("error") {
                    FtStatusMessage(t("Theme Discovery.Load Error"), isError = true, compact = themes.isNotEmpty()) {
                        RetryButton { discovery.retry() }
                    }
                }
            }
            if (discovery.isLoading) full("loading") { FtLoader(if (themes.isEmpty()) LoaderSize.Default else LoaderSize.Compact, label = t("Theme Discovery.Loading")) }
            if (!discovery.isLoading && !discovery.failed && discovery.ids.isEmpty()) full("empty") { FtStatusMessage(t("Theme Discovery.No Themes"), icon = "palette") }
            if (!discovery.isLoading && !discovery.failed && discovery.hasMore && !loadsAutomatically) {
                full("more") { FtButton(t("Theme Discovery.Load More"), { discovery.load(restart = false) }, icon = "plus") }
            }
        }
    }
    viewing?.let { (theme, index) -> ScreenshotViewer(theme.title, theme.screenshots, index) { viewing = null } }
}

@Composable
private fun SharedThemeCard(theme: SharedTheme, onView: (Int) -> Unit) = Column(Modifier.background(Otx.colors.cardInset, Otx.shapes.large)) {
    val scope = LocalSettingsScope.current
    var shown by remember { mutableIntStateOf(0) }
    var isInstalling by remember { mutableStateOf(false) }
    val screenshot = theme.screenshots.getOrNull(shown)
    var broken by remember(screenshot) { mutableStateOf(screenshot == null) }
    Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).clip(Otx.shapes.large).background(Otx.colors.background), Alignment.Center) {
        if (broken) {
            Text(t("Theme Discovery.No Preview"), style = Otx.type.plain)
        } else {
            AsyncImage(screenshot, theme.title, Modifier.fillMaxSize().clickable(role = Role.Button) { onView(shown) }, onError = { broken = true }, contentScale = ContentScale.Fit)
        }
    }
    if (theme.screenshots.size > 1) {
        FlowRow(Modifier.fillMaxWidth().padding(8.dp), Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(8.dp)) {
            theme.screenshots.indices.forEach { index -> ScreenshotChoice(index + 1, "${theme.title} (${index + 1})", index == shown) { shown = index } }
        }
    }
    Column(Modifier.padding(16.dp)) {
        Text(theme.title, Modifier.semantics { heading() }, style = Otx.type.plain.copy(fontSize = 19.2.sp, lineHeight = 24.7.sp, fontWeight = FontWeight.Bold))
        if (!theme.author.isNullOrEmpty()) {
            val profile = "https://github.com/${android.net.Uri.encode(theme.author)}"
            Text(
                "@${theme.author}", Modifier.padding(top = 4.dp).pressLink(LinkTarget(profile, "@${theme.author}")) { scope.host.openLink(profile) }.padding(vertical = 4.dp),
                Otx.colors.link, textDecoration = linkDecoration(), style = Otx.type.plain,
            )
        }
        if (!theme.description.isNullOrEmpty()) Text(theme.description, Modifier.padding(top = 12.dp, bottom = 16.dp), style = Otx.type.plain)
        Row(Modifier.fillMaxWidth().padding(top = 16.dp), Arrangement.spacedBy(8.dp)) {
            val (label, icon) = when (theme.state) {
                "update" -> "Update and Apply" to "arrows-rotate"
                "applied" -> "Applied" to "check"
                "installed" -> "Apply Theme" to "check"
                else -> "Install and Apply" to "download"
            }
            FtButton(t("Theme Discovery.$label"), {
                isInstalling = true
                scope.actions.run({ isInstalling = false }) {
                    tell("settings.installSharedTheme", SharedId(theme.id))
                    isInstalling = false
                }
            }, Modifier.weight(1f), icon, tone = Tone.Primary, enabled = theme.state != "applied" && !isInstalling)
            FtButton(t("Theme Discovery.View on GitHub"), { scope.host.openLink(theme.url) }, Modifier.weight(1f), "fab:github")
        }
    }
}

@Composable
private fun ScreenshotChoice(number: Int, name: String, isShown: Boolean, onClick: () -> Unit) {
    val colors = Otx.colors
    val interactions = remember { MutableInteractionSource() }
    val style = PressStyle(if (isShown) colors.selected else colors.card, radius = 8.dp * Otx.shapes.roundness, pressedRadius = 4.dp * Otx.shapes.roundness, border = colors.border, focus = colors.accent)
    Box(
        Modifier.size(36.dp).pressSurface(interactions, style, isShown).selectable(isShown, interactions, null, role = Role.RadioButton, onClick = onClick).semantics { contentDescription = name },
        Alignment.Center,
    ) { Text("$number", color = if (isShown) colors.onSelected else colors.text, style = Otx.type.supporting) }
}

/** A screenshot over the whole window. Two fingers or a double tap zoom it. */
@Composable
private fun ScreenshotViewer(title: String, screenshots: List<String>, first: Int, onClosed: () -> Unit) = FtDialogWindow(onClosed, DialogLook.Viewer) { close, motion ->
    var index by remember { mutableIntStateOf(first) }
    var zoom by remember(index) { mutableFloatStateOf(1f) }
    var offset by remember(index) { mutableStateOf(Offset.Zero) }
    val gestures = rememberTransformableState { change, pan, _ ->
        zoom = (zoom * change).coerceIn(1f, 5f)
        offset = if (zoom == 1f) Offset.Zero else offset + pan
    }
    Box(motion.fillMaxSize()) {
        AsyncImage(
            screenshots[index], "$title (${index + 1})",
            Modifier.fillMaxSize().pointerInput(index) { detectTapGestures(onDoubleTap = { zoom = if (zoom > 1f) 1f else 2.5f; offset = Offset.Zero }) }.transformable(gestures)
                .graphicsLayer {
                    // Never far enough to lose the picture.
                    val reach = Offset(size.width * (zoom - 1) / 2, size.height * (zoom - 1) / 2)
                    scaleX = zoom
                    scaleY = zoom
                    translationX = offset.x.coerceIn(-reach.x, reach.x)
                    translationY = offset.y.coerceIn(-reach.y, reach.y)
                },
            contentScale = ContentScale.Fit,
        )
        FtIconButton("xmark", t("Close"), close, Modifier.align(Alignment.TopEnd).padding(8.dp), size = 48.dp, tint = Color.White)
        if (screenshots.size > 1) {
            Row(Modifier.align(Alignment.BottomCenter).padding(8.dp).heightIn(min = 48.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                FtIconButton("arrow-left", t("Video.Previous"), { index-- }, size = 48.dp, enabled = index > 0, tint = Color.White)
                Text("${index + 1} / ${screenshots.size}", color = Color.White, style = Otx.type.label)
                FtIconButton("arrow-right", t("Video.Next"), { index++ }, size = 48.dp, enabled = index < screenshots.lastIndex, tint = Color.White)
            }
        }
    }
}
