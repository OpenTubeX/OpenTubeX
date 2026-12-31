package org.opentubex.app.shell.panels

import androidx.activity.compose.BackHandler
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateRectAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathOperation
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import org.opentubex.app.WindowHost
import org.opentubex.app.core.Core
import org.opentubex.app.core.t
import org.opentubex.app.design.BarLevel
import org.opentubex.app.design.BehindSystemBars
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.ControlFillScope
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtFilterChip
import org.opentubex.app.design.FtHelp
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.IconButtonVariant
import org.opentubex.app.design.Otx
import org.opentubex.app.design.OtxPolygons
import org.opentubex.app.design.PolygonShape
import org.opentubex.app.design.keyFocusArea
import org.opentubex.app.design.outlineBounds
import org.opentubex.app.design.scrollsWithBar
import org.opentubex.app.settings.EmbeddedPage
import org.opentubex.app.settings.EmbeddedSettings
import org.opentubex.app.settings.LocalImportOnly
import org.opentubex.app.settings.SettingsPath
import org.opentubex.app.settings.SettingsPlace
import org.opentubex.app.settings.ThemePreferences
import org.opentubex.app.settings.embeddedPageTitle
import org.opentubex.app.settings.isTransferringData
import org.opentubex.app.settings.rememberThemeState
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.NoInput
import org.opentubex.app.shell.PlatformsInput
import org.opentubex.app.shell.QuickSetting
import org.opentubex.app.shell.SettingsWindow
import org.opentubex.app.shell.TutorialPlatform
import org.opentubex.app.shell.TutorialState
import org.opentubex.app.shell.overlays.promptCard
import org.opentubex.app.shell.rememberSlice
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellMotion
import org.opentubex.app.shell.ui.roundness

/** What the tutorial points at. */
enum class TutorialTarget { Navigation, Search, Profile }

/** The introduction for new installations, which the about page can start again. */
object Tutorial {
    var isOpen: Boolean by mutableStateOf(false)
        private set
    internal val targets = mutableStateMapOf<TutorialTarget, Rect>()

    fun open() {
        SettingsWindow.close()
        isOpen = true
        Core.launch("shell.openedTutorial", NoInput())
    }

    internal fun close() {
        isOpen = false
        Core.launch("shell.completeTutorial", NoInput())
    }
}

/** Tells the tutorial where a control is. */
internal fun Modifier.tutorialTarget(target: TutorialTarget): Modifier = onGloballyPositioned { Tutorial.targets[target] = it.boundsInRoot() }

private class Step(val id: String, val icon: String, val key: String, val target: TutorialTarget? = null)

private val STEPS = listOf(
    Step("welcome", "play", "Welcome"),
    Step("preferences", "palette", "Preferences"),
    Step("platforms", "globe", "Platforms"),
    Step("playback", "circle-play", "Playback"),
    Step("navigation", "rss", "Navigation", TutorialTarget.Navigation),
    Step("search", "magnifying-glass", "Search", TutorialTarget.Search),
    Step("profile", "sliders", "Profile Menu", TutorialTarget.Profile),
)

@Serializable
internal class SettingIds(val ids: List<String>)

private val PREFERENCES = SettingIds(listOf("landingPage", "region"))
private val PLAYBACK = SettingIds(
    listOf("defaultQuality", "playNextVideo", "enableSubtitlesByDefault", "rememberHistory", "useSponsorBlock", "useDeArrowTitles", "useDeArrowThumbnails"),
)

private val THEMES = SettingsPath("appearance", "theme")
private val IMPORT = SettingsPath("data", "data")

@Composable
internal fun TutorialOverlay() {
    val state = rememberSlice("shell.tutorial", TutorialState())
    // Read from the start, so that the steps that show them open with them.
    val themes = rememberThemeState().value
    val preferences = rememberSlice("shell.settingControls", PREFERENCES, emptyList<QuickSetting>())
    val playback = rememberSlice("shell.settingControls", PLAYBACK, emptyList<QuickSetting>())
    val steps = remember(state.supportsPlatforms) { STEPS.filter { it.id != "platforms" || state.supportsPlatforms } }
    var index by rememberSaveable { mutableIntStateOf(0) }
    val step = steps[index.coerceIn(steps.indices)]
    // Settings pages that a step opens show in the card, and Back returns to the step.
    val place = remember { SettingsPlace().apply { listsTabs = setOf(IMPORT.category!!, THEMES.category!!) } }
    var isImporting by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        Core.launch("shell.loadRegions", NoInput())
        place.go(if (isImporting) IMPORT else THEMES)
    }
    val showsPage = isImporting || place.path.subpages.isNotEmpty()
    fun leavePages(continues: Boolean) {
        place.go(THEMES)
        if (isImporting && continues) index++
        isImporting = false
    }
    fun back() = if (place.path.subpages.isNotEmpty()) { place.back(); Unit } else leavePages(continues = false)
    BackHandler { if (showsPage) back() else if (index > 0) index-- else Tutorial.close() }

    val title = t("Tutorial.${step.key}.Title")
    TutorialPlace(if (showsPage) null else step.target?.let { Tutorial.targets[it] }, title) {
        val isWide = step.id == "preferences"
        val maxWidth = if (showsPage) 1040.dp else if (isWide) 680.dp else 380.dp
        val padding = if (LocalShellLayout.current.width <= 500.dp) 20.dp else 24.dp
        EmbeddedSettings(place, WindowHost) {
            Box(Modifier.widthIn(max = maxWidth).fillMaxWidth().promptCard().keyFocusArea(step.id to showsPage, traps = true)) {
                if (showsPage) Column(Modifier.fillMaxHeight().padding(top = padding - 8.dp)) {
                    Row(Modifier.padding(horizontal = padding - 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                        FtIconButton("arrow-left", t("Back"), ::back)
                        Text(embeddedPageTitle(place) ?: t("Tutorial.Welcome.Import Data"), Modifier.weight(1f).semantics { heading() }, style = Otx.type.sectionTitle)
                    }
                    CompositionLocalProvider(LocalImportOnly provides true) { EmbeddedPage(place, Modifier.weight(1f)) }
                    // Pages that import a picked file bring their own button, as moving on would drop that file, also while it is read.
                    if (if (isImporting) place.path.subpages.isEmpty() else place.path.subpages.last().id == "theme") Box(Modifier.fillMaxWidth().padding(padding), Alignment.CenterEnd) {
                        FtButton(
                            if (isImporting) t("Tutorial.Next") else t("Tutorial.Done"), { leavePages(continues = true) }, icon = if (isImporting) "arrow-right" else "check",
                            enabled = !isImporting || !isTransferringData,
                        )
                    }
                } else {
                    Column(Modifier.scrollsWithBar().padding(padding), horizontalAlignment = Alignment.CenterHorizontally) {
                        StepHeader(steps.size, index, step.icon, title)
                        Text(
                            if (step.id == "profile") state.profileDescription else t("Tutorial.${step.key}.Description"),
                            Modifier.padding(top = 8.dp, bottom = 20.dp),
                            style = Otx.type.body, color = Otx.colors.textSecondary, textAlign = TextAlign.Center,
                        )
                        when (step.id) {
                            "welcome" -> {
                                FtButton(t("Tutorial.Welcome.Start Fresh"), { index++ }, Modifier.fillMaxWidth(), icon = "arrow-right")
                                FtButton(t("Tutorial.Welcome.Import Data"), {
                                    place.go(IMPORT)
                                    isImporting = true
                                }, Modifier.padding(top = 8.dp).fillMaxWidth(), icon = "import", variant = ButtonVariant.Outlined)
                            }
                            "preferences" -> {
                                ThemePreferences(themes)
                                Controls(preferences, fitsContent = true, top = 11.dp)
                            }
                            "playback" -> Controls(playback)
                            "platforms" -> Platforms(state.platforms)
                        }
                        if (index > 0) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp, Alignment.End)) {
                            val isLast = index == steps.lastIndex
                            FtButton(t("Back"), { index-- }, icon = "arrow-left", variant = ButtonVariant.Outlined)
                            FtButton(if (isLast) t("Tutorial.Finish") else t("Tutorial.Next"), { if (isLast) Tutorial.close() else index++ }, icon = if (isLast) "check" else "arrow-right")
                        }
                    }
                    FtIconButton("xmark", t("Tutorial.Skip"), Tutorial::close, Modifier.align(Alignment.TopEnd).padding(padding - 19.dp), IconButtonVariant.Base, size = 34.dp, iconSize = 21.dp)
                }
            }
        }
    }
}

/** Dims the window apart from what the tutorial explains, and puts the card beside that. */
@Composable
private fun TutorialPlace(target: Rect?, title: String, card: @Composable () -> Unit) {
    val ring = Otx.colors.primary
    val corner = 12.dp * roundness()
    // Moves from one control to the next, and appears around the first one.
    val highlight = target?.let { animateRectAsState(it, ShellMotion.defaultSpatial(), label = "highlight").value }
    val systemBar = WindowInsets.navigationBars.getBottom(LocalDensity.current)
    val shade = Color.Black.copy(alpha = 0.72f)
    BehindSystemBars(BarLevel.Tutorial, shade, shade)
    Box(
        Modifier
            .fillMaxSize()
            .pointerInput(Unit) { detectTapGestures {} }
            .drawBehind {
                if (highlight == null) return@drawBehind drawRect(shade)
                val hole = Path().apply { addRoundRect(RoundRect(highlight.copy(bottom = highlight.bottom.coerceAtMost(size.height - systemBar)), CornerRadius(corner.toPx()))) }
                drawPath(Path.combine(PathOperation.Difference, Path().apply { addRect(Rect(Offset.Zero, size)) }, hole), shade)
                // The ring is inside of what it marks.
                clipPath(hole) { drawPath(hole, ring, style = Stroke(4.dp.toPx())) }
            }
            .semantics { paneTitle = title },
    ) {
        Layout(card, Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing).padding(12.dp)) { measurables, constraints ->
            val placeable = measurables.first().measure(constraints.copy(minWidth = 0, minHeight = 0))
            layout(constraints.maxWidth, constraints.maxHeight) {
                val spareWidth = (constraints.maxWidth - placeable.width).coerceAtLeast(0)
                val spareHeight = (constraints.maxHeight - placeable.height).coerceAtLeast(0)
                val shown = target?.translate(-(coordinates?.boundsInRoot()?.topLeft ?: Offset.Zero))
                val gap = 14.dp.toPx()
                val (x, y) = when {
                    shown == null -> spareWidth / 2f to spareHeight / 2f
                    // The rail of wide windows is as tall as they are.
                    shown.height > constraints.maxHeight / 2 -> shown.right + gap to spareHeight / 2f
                    else -> {
                        val below = shown.bottom + gap
                        shown.center.x - placeable.width / 2f to if (below <= spareHeight) below else shown.top - gap - placeable.height
                    }
                }
                placeable.place(x.toInt().coerceIn(0, spareWidth), y.toInt().coerceIn(0, spareHeight))
            }
        }
    }
}

@Composable
private fun StepHeader(count: Int, index: Int, icon: String, title: String) {
    Row(Modifier.padding(bottom = 20.dp), Arrangement.spacedBy(6.dp)) {
        repeat(count) {
            val isCurrent = it == index
            val width by animateDpAsState(if (isCurrent) 22.dp else 7.dp, ShellMotion.fastSpatial(), label = "dot")
            val color by animateColorAsState(if (isCurrent) Otx.colors.primary else Otx.colors.textTertiary, ShellMotion.fastEffects(), label = "dot")
            Box(Modifier.size(width.coerceAtLeast(0.dp), 7.dp).background(color, CircleShape))
        }
    }
    ControlFillScope { Box(Modifier.size(48.dp).background(Otx.colors.primary, remember { PolygonShape(OtxPolygons.cookie9) }), Alignment.Center) { ShellIcon(icon, size = 26.dp, tint = Otx.colors.onPrimary) } }
    Text(title, Modifier.padding(top = 16.dp).semantics { heading() }, style = Otx.type.sectionTitle, textAlign = TextAlign.Center)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColumnScope.Controls(settings: List<QuickSetting>, fitsContent: Boolean = false, top: Dp = 0.dp) {
    val (toggles, choices) = settings.partition { it.control == "toggle" }
    FlowRow(
        Modifier.padding(top = top, bottom = 20.dp),
        Arrangement.spacedBy(4.dp, Alignment.CenterHorizontally),
        Arrangement.spacedBy(20.dp),
    ) {
        // The marks beside a field have as much room at its start, which keeps the field in the middle.
        for (setting in choices) QuickSettingControl(
            setting, (if (fitsContent) Modifier.widthIn(min = 280.dp, max = 360.dp).width(IntrinsicSize.Max) else Modifier.widthIn(max = 360.dp)).padding(start = 30.dp).outlineBounds(), marksWidth = 30.dp,
        )
    }
    if (toggles.isNotEmpty()) Column(Modifier.fillMaxWidth().padding(bottom = 20.dp), Arrangement.spacedBy(4.dp)) {
        // As far to the end as the control moves to the start, for its room to be in the card.
        for (setting in toggles) Row(Modifier.offset(x = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            QuickSettingControl(setting, Modifier.weight(1f, fill = false))
            // The switch keeps room at its end, which would set the button apart from the label.
            setting.tooltip?.let { FtHelp(it, Modifier.offset(x = (-7).dp)) }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColumnScope.Platforms(platforms: List<TutorialPlatform>) {
    val enabled = platforms.filter(TutorialPlatform::isEnabled).map(TutorialPlatform::id)
    Text(t("Settings.General Settings.Platforms You Use"), Modifier.padding(bottom = 8.dp), color = Otx.colors.textSecondary, style = Otx.type.label)
    FlowRow(Modifier.padding(bottom = 20.dp), Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(8.dp)) {
        for (platform in platforms) FtFilterChip(platform.name, platform.isEnabled, {
            Core.launch("shell.setPlatforms", PlatformsInput(if (platform.isEnabled) enabled - platform.id else enabled + platform.id))
        }, icon = platform.icon)
    }
}
