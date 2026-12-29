package org.opentubex.app.shell.panels

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import java.util.Locale
import kotlinx.coroutines.launch
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.Translations
import org.opentubex.app.core.t
import org.opentubex.app.design.Otx
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.lineWidth
import org.opentubex.app.shell.HighlightedText
import org.opentubex.app.shell.IdInput
import org.opentubex.app.shell.LocalShellLayout
import org.opentubex.app.shell.NoInput
import org.opentubex.app.shell.PaletteInput
import org.opentubex.app.shell.PaletteResult
import org.opentubex.app.shell.PaletteRow
import org.opentubex.app.shell.PaletteRowsInput
import org.opentubex.app.shell.PaletteSearchInput
import org.opentubex.app.shell.ShellProfiles
import org.opentubex.app.shell.bars.Loader
import org.opentubex.app.shell.keys.hasHardwareKeyboard
import org.opentubex.app.shell.overlays.PanelPlace
import org.opentubex.app.shell.overlays.ShellOverlays
import org.opentubex.app.shell.rememberSlice
import org.opentubex.app.shell.tabs.Tab
import org.opentubex.app.shell.ui.ProfilePicture
import org.opentubex.app.shell.ui.ShellIcon
import org.opentubex.app.shell.ui.ShellIconButton
import org.opentubex.app.shell.ui.ShellPicture
import org.opentubex.app.shell.ui.ShellType
import org.opentubex.app.shell.ui.roundness

/** Runs commands and finds settings, playlists, tabs and videos by typing. */
internal fun openCommandPalette(tab: Tab) =
    ShellOverlays.openPanel(PanelPlace.Palette, 680.dp, title = { t("CommandPalette.Title") }) { close -> CommandPalette(tab, close) }

@Composable
private fun CommandPalette(tab: Tab, close: () -> Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    var result by remember { mutableStateOf<PaletteResult?>(null) }
    val rows = remember { mutableStateListOf<PaletteRow>() }
    var selected by remember { mutableIntStateOf(0) }
    var isSearching by remember { mutableStateOf(true) }
    val layout = LocalShellLayout.current
    val keyboardAttached = LocalConfiguration.current.hasHardwareKeyboard()
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current

    fun show(next: PaletteResult?) {
        next ?: return
        result = next
        rows.clear()
        rows.addAll(next.rows)
    }
    LaunchedEffect(Unit) {
        runCatching { focus.requestFocus() }
        // The sheet that this opened from takes the keyboard with it.
        keyboard?.show()
        try {
            Core.callRaw("shell.openPalette", Core.json.encodeToJsonElement(PaletteInput.serializer(), PaletteInput(tab.entry.route, layout.isPhone, layout.isTablet, keyboardAttached)))
        } catch (error: CoreException) {
            close()
        }
    }
    DisposableEffect(Unit) { onDispose { Core.launch("shell.closePalette", NoInput()) } }
    LaunchedEffect(query) {
        isSearching = true
        try {
            // Commands answer at once, and videos of a large library follow.
            show(Core.call<PaletteSearchInput, PaletteResult?>("shell.searchPalette", PaletteSearchInput(query, videos = false)))
            selected = 0
            list.scrollToItem(0)
            if (query.isNotBlank()) show(Core.call<PaletteSearchInput, PaletteResult?>("shell.searchPalette", PaletteSearchInput(query, videos = true)))
        } catch (error: CoreException) {
            show(PaletteResult())
        }
        isSearching = false
    }
    LaunchedEffect(result) {
        val shown = result ?: return@LaunchedEffect
        snapshotFlow { list.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0 }.collect { last ->
            if (rows.size < shown.total && last >= rows.size - 15) {
                val more = runCatching { Core.call<PaletteRowsInput, List<PaletteRow>>("shell.paletteRows", PaletteRowsInput(rows.size)) }.getOrDefault(emptyList())
                // The core may already answer with the rows of the next search, some of which can be here too.
                if (result === shown) {
                    val known = rows.mapTo(HashSet(), PaletteRow::id)
                    rows += more.filter { it.id !in known }
                }
            }
        }
    }
    fun run(row: PaletteRow) {
        if (!row.isEnabled) return
        // The command may open a panel of its own.
        Core.launch("shell.runPalette", IdInput(row.id))
        keyboard?.hide()
        close()
    }
    fun move(by: Int) {
        if (rows.isEmpty()) return
        selected = (selected + by).mod(rows.size)
        scope.launch { list.animateScrollToItem(selected) }
    }

    Column(
        Modifier.onPreviewKeyEvent { event ->
            if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
            when (event.key) {
                Key.DirectionDown -> move(1)
                Key.DirectionUp -> move(-1)
                Key.Escape -> close()
                else -> return@onPreviewKeyEvent false
            }
            true
        },
    ) {
        PaletteHeader(query, focus, isSearching, onChange = { query = it }, onRun = { rows.getOrNull(selected)?.let(::run) }, close)
        val count = result?.label.orEmpty()
        Box(Modifier.semantics {
            liveRegion = LiveRegionMode.Polite
            contentDescription = count
        })
        if (rows.isEmpty() && !isSearching) Text(
            t("CommandPalette.No Results"), Modifier.fillMaxWidth().padding(vertical = 48.dp),
            color = Otx.colors.textSecondary, style = ShellType.style(17, 24, FontWeight.SemiBold), textAlign = TextAlign.Center,
        )
        val profiles = rememberSlice("shell.profiles", ShellProfiles())
        LazyColumn(Modifier.weight(1f, fill = false).fillMaxWidth().ftScrollbar(list), state = list, contentPadding = PaddingValues(start = 8.dp, top = 6.dp, end = 8.dp, bottom = 10.dp)) {
            items(rows.size, key = { rows[it].id }, contentType = { "command" }) { index ->
                val row = rows[index]
                val startsGroup = row.group != rows.getOrNull(index - 1)?.group
                if (startsGroup) Text(
                    row.group.uppercase(Locale.forLanguageTag(Translations.catalog.locale)),
                    Modifier.padding(start = 12.dp, top = 12.dp, bottom = 6.dp).semantics { heading() },
                    color = Otx.colors.textSecondary,
                    style = ShellType.style(11, 14, FontWeight.SemiBold).copy(letterSpacing = 0.04.em),
                )
                PaletteRowView(
                    row, profiles,
                    isSelected = index == selected,
                    isFirst = startsGroup,
                    isLast = row.group != rows.getOrNull(index + 1)?.group,
                ) { run(row) }
            }
        }
        if (keyboardAttached && !layout.isPhone) PaletteHints()
    }
}

@Composable
private fun PaletteHeader(query: String, focus: FocusRequester, isSearching: Boolean, onChange: (String) -> Unit, onRun: () -> Unit, close: () -> Unit) {
    val colors = Otx.colors
    var isFocused by remember { mutableStateOf(false) }
    Row(Modifier.padding(start = 14.dp, top = 12.dp, end = 8.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier.weight(1f).height(48.dp)
                .background(colors.text.copy(alpha = 0.12f), Otx.shapes.full)
                .border(lineWidth(if (isFocused) 2.dp else 1.dp), if (isFocused) colors.accent else colors.divider, Otx.shapes.full)
                .padding(start = 16.dp, end = 12.dp),
            Arrangement.spacedBy(10.dp),
            Alignment.CenterVertically,
        ) {
            if (isSearching) Loader() else ShellIcon("magnifying-glass", size = 20.dp)
            Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                if (query.isEmpty()) Text(t("CommandPalette.Search Placeholder"), style = Otx.type.field, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val label = t("CommandPalette.Search Label")
                BasicTextField(
                    query,
                    onChange,
                    Modifier.fillMaxWidth().focusRequester(focus).onFocusChanged { isFocused = it.isFocused }.onPreviewKeyEvent { event ->
                        val runs = event.key == Key.Enter || event.key == Key.NumPadEnter || event.key == Key.DirectionCenter
                        if (runs && event.type == KeyEventType.KeyDown) onRun()
                        runs
                    }.semantics { contentDescription = label },
                    singleLine = true,
                    textStyle = Otx.type.field.copy(color = colors.text),
                    cursorBrush = SolidColor(colors.primary),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go),
                    keyboardActions = KeyboardActions(onGo = { onRun() }),
                )
            }
            if (query.isNotEmpty()) ShellIconButton("xmark", t("Search Bar.Clear Input"), { onChange("") }, size = 24.dp, iconSize = 18.dp, tint = colors.textSecondary)
        }
        ShellIconButton("xmark", t("Close"), close, iconSize = 16.dp)
    }
    Box(Modifier.fillMaxWidth().height(lineWidth(1.dp)).background(colors.divider))
}

/** The rows of a group form one list with large outer corners. The selected one is round by itself. */
@Composable
private fun PaletteRowView(row: PaletteRow, profiles: ShellProfiles, isSelected: Boolean, isFirst: Boolean, isLast: Boolean, onClick: () -> Unit) {
    val colors = Otx.colors
    val roundness = roundness()
    val large = 20.dp * roundness
    val small = 4.dp * roundness
    val top = if (isFirst || isSelected) large else small
    val bottom = if (isLast || isSelected) large else small
    val interactions = remember { MutableInteractionSource() }
    val isPressed by interactions.collectIsPressedAsState()
    val fill = if (isPressed && row.isEnabled) colors.primary.copy(alpha = 0.26f) else if (isSelected) colors.primary.copy(alpha = 0.16f) else colors.text.copy(alpha = 0.05f)
    val profile = row.profile?.let { id -> profiles.profiles.find { it.id == id } }
    CompositionLocalProvider(LocalContentColor provides if (row.isEnabled) colors.text else colors.textSecondary) {
        Row(
            Modifier.padding(top = if (isFirst) 0.dp else 2.dp).fillMaxWidth()
                .clip(RoundedCornerShape(top, top, bottom, bottom)).background(fill)
                .clickable(interactions, indication = null, enabled = row.isEnabled, onClick = onClick)
                .heightIn(min = 60.dp).padding(horizontal = 12.dp, vertical = 6.dp),
            Arrangement.spacedBy(12.dp),
            Alignment.CenterVertically,
        ) {
            Box(Modifier.size(22.dp), Alignment.Center) {
                if (profile != null) ProfilePicture(profile, 20.dp)
                else ShellPicture(row.image, row.icon ?: "terminal", 20.dp, tint = LocalContentColor.current)
            }
            Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                Text(row.label.toText(), style = Otx.type.field, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (row.detail.isNotEmpty()) Text(row.detail, style = Otx.type.caption, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (row.shortcut.isNotEmpty()) KeyCap(row.shortcut)
        }
    }
}

@Composable
private fun KeyCap(text: String) = Text(
    text,
    Modifier.background(Otx.colors.text.copy(alpha = 0.22f), Otx.shapes.extraSmall).border(lineWidth(1.dp), Otx.colors.divider, Otx.shapes.extraSmall).widthIn(min = 20.dp).padding(horizontal = 6.dp, vertical = 4.dp),
    color = Otx.colors.textSecondary, style = ShellType.style(11, 11), textAlign = TextAlign.Center,
)

/** What the keys do, below the results. */
@Composable
private fun PaletteHints() {
    Box(Modifier.fillMaxWidth().height(lineWidth(1.dp)).background(Otx.colors.divider))
    Row(Modifier.padding(horizontal = 18.dp, vertical = 9.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
        for ((keys, label) in listOf(
            listOf(t("CommandPalette.Keys.Up"), t("CommandPalette.Keys.Down")) to t("CommandPalette.Move"),
            listOf(t("Keys.enter")) to t("CommandPalette.Run"),
            listOf(t("CommandPalette.Keys.Escape")) to t("Close"),
        )) {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                keys.forEach { KeyCap(it) }
                Text(label, color = Otx.colors.textSecondary, style = ShellType.style(11, 14))
            }
        }
    }
}

/** The matching letters in bold. */
private fun List<HighlightedText>.toText(): AnnotatedString = buildAnnotatedString {
    for (part in this@toText) if (part.highlighted) withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(part.text) } else append(part.text)
}
