package org.opentubex.app.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.BoxWithConstraintsScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.*
import org.opentubex.app.shell.panels.QuickSettingsPreview
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState

/** How much the tabs above a customizer take. */
private val LocalTabsHeight = staticCompositionLocalOf { 0.dp }

/** A drawing of what is changed above the list that changes it, or beside it where there is room. */
@Composable
internal fun Customizer(preview: @Composable (Modifier) -> Unit, editor: @Composable (Modifier) -> Unit) = BoxWithConstraints(Modifier.fillMaxSize()) {
    // A share of the page with its tabs, without what the system draws over.
    val previewHeight = ((maxHeight + LocalTabsHeight.current - LocalPageInsets.current.calculateBottomPadding()) * 0.3f).coerceIn(120.dp, 280.dp)
    if (maxWidth <= 760.dp) {
        Column {
            Box(Modifier.fillMaxWidth().height(previewHeight).background(Otx.colors.background).padding(12.dp), Alignment.Center) { preview(Modifier.fillMaxSize()) }
            HorizontalDivider(thickness = lineWidth(), color = Otx.colors.divider)
            editor(Modifier.weight(1f).fillMaxWidth())
        }
    } else {
        Row {
            editor(Modifier.weight(1f).fillMaxHeight())
            VerticalDivider(color = Otx.colors.divider)
            Box(Modifier.weight(1.25f).fillMaxHeight().background(Otx.colors.background).padding(16.dp), Alignment.Center) { preview(Modifier.fillMaxWidth().height(320.dp)) }
        }
    }
}

@Composable
private fun rememberOrder(list: String): List<OrderedItem> = rememberSlice<ListInput, OrderedList>("settings.orderedList", ListInput(list)).value?.items.orEmpty()

/** Settings below a list, as the parts of one card. */
private fun LazyListScope.options(vararg ids: String) {
    val rows = ids.filter { it !in SettingsPages.states?.hidden.orEmpty() }.mapNotNull { SettingsTree.loaded?.row(it) }
    itemsIndexed(rows, { _, row -> row.id }) { index, row ->
        val isFirst = index == 0
        val isLast = index == rows.lastIndex
        Box(
            Modifier.padding(top = if (isFirst) 8.dp else 0.dp).widthIn(max = 720.dp).fillMaxWidth().background(Otx.colors.section, cardShape(isFirst, isLast))
                .padding(start = 12.dp, top = if (isFirst) 8.dp else 0.dp, end = 12.dp, bottom = if (isLast) 8.dp else 0.dp).highlight(isHighlighted(row.id)),
        ) { if (row.control == "switch") OptionSwitch(row) else OptionSelect(row) }
    }
}

@Composable
private fun OptionSwitch(row: SettingsRow) {
    val actions = LocalSettingsScope.current.actions
    FtSwitch(row.label(), rememberValue(row.settingId).value.isOn != row.inverted, { actions.change(row, it != row.inverted) }, Modifier.fillMaxWidth(), after = { RowMarksOnly(row) })
}

@Composable
private fun OptionSelect(row: SettingsRow) {
    val actions = LocalSettingsScope.current.actions
    val (value, options) = rememberSelect(row) ?: return
    Row(Modifier.padding(start = 8.dp, top = 16.dp, bottom = 8.dp).changedMark(rememberMarks(row).isChanged, inset = 0.dp)) {
        FtSelect(row.label(), options, value, { actions.change(row, it) }, Modifier.weight(1f).outlineBounds(), row.icon)
        Box(Modifier.padding(start = 8.dp).height(fieldHeight()), Alignment.Center) { RowMarksOnly(row) }
    }
}

@Composable
internal fun NavigationCustomizer(open: OpenSubpage) {
    // Starts with the layout in use, unless a search leads to something of one. The other one matters where windows change their size.
    val startsWithRail = when (open.argument) { "desktop" -> true; "mobile" -> false; else -> Otx.window.isTablet }
    var usesRail by rememberSaveable(startsWithRail) { mutableStateOf(startsWithRail) }
    val scenes = listOf(Tab(true, t("Settings.Interface Customizer.Desktop"), "display"), Tab(false, t("Settings.Interface Customizer.Mobile"), "smartphone"))
    Customizer({ modifier ->
        WithScenes(scenes, usesRail, { usesRail = it }, modifier) { NavigationPreview(rememberOrder("navigationItems"), usesRail, it) }
    }) { modifier ->
        OrderEditor("navigationItems", OrderTexts(t("Settings.General Settings.Navigation.Add Item")), modifier, below = {
            if (usesRail) options("hideActiveSubscriptions") else options("alwaysShowNavigationBar", "floatingNavigationBar", "navigationBarLabels", "phoneHistoryButtons")
        })
    }
}

@Composable
internal fun SubscriptionTabsCustomizer() = Customizer({ SubscriptionTabsPreview(rememberOrder("subscriptionTabs"), it) }) { modifier ->
    OrderEditor("subscriptionTabs", OrderTexts(add = null, turnedOff = t("Settings.Subscription Tabs.Hidden")), modifier, t("Settings.Subscription Tabs.Hint"))
}

// --- The player

@Serializable
private data class KindInput(val kind: String)

@Serializable
private class PartInput(val kind: String, val id: String, val shown: Boolean)

@Immutable
@Serializable
private class PlayerPart(val id: String, val label: String, val shown: Boolean)

/** The tabs that the lists of the player are on. */
private val PLAYER_LISTS = mapOf(
    "controlBarButtons" to "controlBar", "playerMenuControls" to "controlBar", "hiddenPlayerMenuControls" to "controlBar", "fullscreenActions" to "fullscreenActions",
    "phoneMiniPlayerControls" to "miniPlayer", "floatingMiniPlayerControls" to "miniPlayer", "mediaNotificationButtons" to "mediaNotification",
)

private const val PLAYER_PAGE = "customize-player"

private class CustomizerPart(val id: String, val titleKey: String, val icon: String) {
    /** The page that shows only this part. */
    val page get() = "$PLAYER_PAGE-$id"
}

private val PLAYER_PARTS = listOf(
    CustomizerPart("controlBar", "Settings.Control Bar.Title", "control-bar"),
    CustomizerPart("fullscreenActions", "Settings.Fullscreen Actions.Title", "expand"),
    CustomizerPart("miniPlayer", "Settings.Mini Player Controls.Title", "picture-in-picture"),
    CustomizerPart("mediaNotification", "Settings.Media Notification.Title", "bell-plain"),
)

internal val PlayerPartPages: Map<String, CustomSubpage> = PLAYER_PARTS.associate { it.page to CustomSubpage(it.titleKey, it.icon) { _ -> PlayerPartPage(it) } }

@Composable
private fun BoxWithConstraintsScope.playerTabsFit(tabs: List<Tab<String>>) = stackedTabsFit(tabs, maxWidth - 24.dp)

@Composable
private fun playerTabs() = PLAYER_PARTS.map { Tab(it.id, t(it.titleKey), it.icon) }

/** The parts of the player as tabs, or as a list that opens them as pages where the names of the tabs do not fit. */
@Composable
internal fun PlayerCustomizer(open: OpenSubpage) = BoxWithConstraints(Modifier.fillMaxSize()) {
    val place = LocalSettingsScope.current.place
    val requested = open.argument ?: PLAYER_LISTS[LocalHighlight.current?.key]
    var tab by rememberSaveable(open.argument) { mutableStateOf(requested) }
    val tabs = playerTabs()
    if (!playerTabsFit(tabs)) {
        // The tab that a search leads to, or that was open while the tabs still had room
        LaunchedEffect(tab) { PLAYER_PARTS.find { it.id == tab }?.let { place.forward(it.page) } }
        PageList(place.pathOf(open), pageItems {
            for (part in PLAYER_PARTS) card(part.id, "part") { LinkRow(SettingsRow(part.page, "subpage", labelKey = part.titleKey, icon = part.icon)) { place.openSubpage(part.page) } }
        })
        return@BoxWithConstraints
    }
    val shown = tab ?: PLAYER_PARTS.first().id
    LaunchedEffect(shown) { tab = shown }
    if (isHighlighted(PAGE_TAB)) RevealHighlight()
    Column(Modifier.fillMaxSize()) {
        FtTabs(
            tabs, shown, { tab = it }, Modifier.fillMaxWidth().padding(12.dp, 8.dp), stacks = true,
            tabModifier = { Modifier.highlight(it == shown && isHighlighted(PAGE_TAB), gap = 1.dp, radius = 24.dp) },
        )
        HorizontalDivider(thickness = lineWidth(), color = Otx.colors.divider)
        CompositionLocalProvider(LocalTabsHeight provides Otx.window.touchTarget + 17.dp) { PlayerPartEditor(shown) }
    }
}

@Composable
private fun PlayerPartPage(part: CustomizerPart) = BoxWithConstraints(Modifier.fillMaxSize()) {
    val place = LocalSettingsScope.current.place
    val fits = playerTabsFit(playerTabs())
    // Such as after turning the phone
    LaunchedEffect(fits) { if (fits) place.go(place.path.copy(subpages = place.path.subpages.dropLast(2) + OpenSubpage(PLAYER_PAGE, part.id))) }
    val isWhole = isHighlighted(PAGE_TAB)
    Box(Modifier.fillMaxSize().highlight(isWhole, gap = (-8).dp, radius = 12.dp)) { PlayerPartEditor(part.id) }
    if (isWhole) RevealHighlight()
}

@Composable
private fun PlayerPartEditor(part: String) {
    val controls = rememberSlice<PlayerControls>("settings.playerControls").value
    when (part) {
        "controlBar" -> {
            var scene by rememberSaveable { mutableStateOf(PlayerScene.Playing) }
            val canRotate by rememberSetting("showRotateScreenButton", false)
            val scenes = listOfNotNull(
                Tab(PlayerScene.Playing, t("Settings.Interface Customizer.Playing"), "play"), Tab(PlayerScene.Menu, t("Settings.Interface Customizer.Player Menu"), "gear"),
                // Full screen only looks different with that button.
                Tab(PlayerScene.Fullscreen, t("Settings.Interface Customizer.Fullscreen"), "expand").takeIf { canRotate },
            )
            Customizer({ modifier ->
                WithScenes(scenes, scene, { scene = it }, modifier) { PlayerPreview(controls?.bar.orEmpty().map { it.item }, controls?.preview.orEmpty(), emptyList(), scene, it) }
            }) { PlacementEditor(it) }
        }
        "fullscreenActions" -> {
            val actions = rememberOrder("fullscreenActions")
            Customizer({ PlayerPreview(controls?.bar.orEmpty().map { it.item }, emptyList(), actions.filterNot { it.turnedOff }, PlayerScene.Fullscreen, it) }) { modifier ->
                OrderEditor(
                    "fullscreenActions", OrderTexts(t("Settings.Fullscreen Actions.Add Action"), t("Settings.Fullscreen Actions.Empty"), t("Settings.Fullscreen Actions.Disabled")),
                    modifier, t("Settings.Fullscreen Actions.Availability Hint"),
                )
            }
        }
        "miniPlayer" -> MiniPlayerCustomizer()
        "mediaNotification" -> {
            val buttons = rememberOrder("mediaNotificationButtons")
            var isPlaylist by rememberSaveable { mutableStateOf(true) }
            val scenes = listOf(Tab(true, t("Settings.Media Notification.Playlist"), "list"), Tab(false, t("Settings.Media Notification.Single Video"), "play"))
            Customizer({ modifier -> WithScenes(scenes, isPlaylist, { isPlaylist = it }, modifier) { NotificationPreview(buttons.filterNot { it.turnedOff }, isPlaylist, it) } }) { modifier ->
                OrderEditor(
                    "mediaNotificationButtons", OrderTexts(t("Settings.Media Notification.Add Button"), t("Settings.Media Notification.Empty"), t("Settings.Fullscreen Actions.Disabled")),
                    modifier, t("Settings.Media Notification.Hint"),
                )
            }
        }
    }
}

@Composable
private fun <T> WithScenes(scenes: List<Tab<T>>, scene: T, onSelect: (T) -> Unit, modifier: Modifier, preview: @Composable (Modifier) -> Unit) =
    Column(modifier, Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally) {
        BoxWithConstraints { FtSegmentedTabs(scenes, scene, onSelect, stacked = !segmentedTabsFit(scenes, maxWidth, Otx.type.label), textStyle = Otx.type.label, wraps = true) }
        preview(Modifier.weight(1f).fillMaxWidth())
    }

@Composable
private fun MiniPlayerCustomizer() {
    val actions = LocalSettingsScope.current.actions
    val startsFloating = isHighlighted("floatingMiniPlayerControls")
    var isFloating by rememberSaveable { mutableStateOf(startsFloating) }
    val kind = if (isFloating) "floating" else "phone"
    val list = "${kind}MiniPlayerControls"
    // Those of the other layout must not show for this one until its own arrive, as a change would save them for it.
    val (parts, buttons) = key(kind) { rememberSlice<KindInput, List<PlayerPart>>("settings.miniPlayerParts", KindInput(kind)).value.orEmpty() to rememberOrder(list) }
    val scenes = listOf(Tab(true, t("Settings.Interface Customizer.Desktop"), "display"), Tab(false, t("Settings.Interface Customizer.Mobile"), "smartphone"))
    Customizer({ modifier ->
        WithScenes(scenes, isFloating, { isFloating = it }, modifier) { MiniPlayerPreview(buttons, parts.filter { it.shown }.mapTo(HashSet()) { it.id }, isFloating, it) }
    }) { modifier ->
        val highlight = LocalHighlight.current
        val found = if (highlight?.key == list) parts.find { it.label == highlight.label } else null
        key(list) {
            OrderEditor(list, OrderTexts(t("Settings.Mini Player Controls.Add Button")), modifier, t("Settings.Mini Player Controls.${if (isFloating) "Desktop" else "Mobile"} Hint"), aboveTarget = found?.let { "parts" }, above = {
                // One item, so that the switches line up.
                if (parts.isNotEmpty()) item("parts") {
                    Column(Modifier.widthIn(max = 720.dp).padding(horizontal = 8.dp)) {
                        for (part in parts) key(part.id) {
                            FtSwitch(part.label, part.shown, { actions.run { tell("settings.showMiniPlayerPart", PartInput(kind, part.id, it)) } }, Modifier.padding(bottom = 16.dp).highlight(part == found))
                        }
                    }
                }
            })
        }
    }
}

// --- Where the player's controls are

@Immutable
@Serializable
private class PlayerControls(val bar: List<PlacedControl>, val menu: List<PlacedControl>, val hidden: List<PlacedControl>, val preview: List<PreviewEntry>, val isDefault: Boolean)

@Immutable
@Serializable
private data class PlacedControl(
    val id: String,
    val label: String,
    val icon: String? = null,
    val required: Boolean = false,
    /** The groups that it can move to from here. */
    val higher: String? = null,
    val lower: String? = null,
) {
    val item get() = OrderedItem(id, label, icon, required)
}

@Serializable
private class PlaceInput(val id: String, val placement: String)

/** The chapters button stays beside the time. */
private const val FIXED_CONTROL = "chapters"

@Composable
private fun PlacementEditor(modifier: Modifier) {
    val actions = LocalSettingsScope.current.actions
    val state = rememberSlice<PlayerControls>("settings.playerControls").value ?: return
    val announce = rememberMoveAnnouncer()
    var bar by remember(state) { mutableStateOf(state.bar) }
    var menu by remember(state) { mutableStateOf(state.menu) }
    val scroll = rememberLazyListState()
    val dragging = rememberReorderableLazyListState(scroll) { from, to ->
        // An item only moves within its group.
        for ((group, update) in listOf<Pair<List<PlacedControl>, (List<PlacedControl>) -> Unit>>(bar to { bar = it }, menu to { menu = it })) {
            val start = group.indexOfFirst { it.id == from.key }
            val end = group.indexOfFirst { it.id == to.key }
            if (start >= 0 && end >= 0 && group[end].id != FIXED_CONTROL) update(group.toMutableList().apply { add(end, removeAt(start)) })
        }
    }
    fun save(list: String, id: String) {
        val order = if (list == "controlBar") bar else menu
        val saved = if (list == "controlBar") state.bar else state.menu
        if (order == saved) return
        val index = order.indexOfFirst { it.id == id }
        actions.run({ bar = state.bar; menu = state.menu }) {
            tell("settings.moveItem", MoveInput(list, id, order.map { it.id }))
            announce(order[index].label, index, order.size)
        }
    }
    // The handles keep the callbacks that they began with, from before the last move.
    val drop by rememberUpdatedState { list: String, id: String -> save(list, id) }
    fun LazyListScope.group(list: String?, title: String, controls: List<PlacedControl>, onChange: (List<PlacedControl>) -> Unit) {
        item("heading $title") {
            Text(
                title.uppercase(), Modifier.widthIn(max = 720.dp).fillMaxWidth().padding(top = if (list == "controlBar") 0.dp else 18.dp, bottom = 8.dp).semantics { heading() },
                Otx.colors.textSecondary, style = Otx.type.label.copy(fontWeight = FontWeight.SemiBold),
            )
        }
        if (controls.isEmpty()) item("empty $title") { FtStatusMessage(t("Settings.Control Bar.Empty"), Modifier.padding(bottom = 8.dp), "list", compact = true) }
        itemsIndexed(controls, { _, control -> control.id }, { _, _ -> "control" }) { index, control ->
            val movable = list != null && control.id != FIXED_CONTROL
            ReorderableItem(dragging, control.id, Modifier.widthIn(max = 720.dp), enabled = movable) { isDragging ->
                OrderRow(
                    control.item, index == 0, index == controls.lastIndex, isDragging,
                    handle = { handle -> if (movable) handle.draggableHandle(onDragStopped = { drop(list!!, control.id) }) else handle },
                    canMoveUp = index > 0 && controls[index - 1].id != FIXED_CONTROL,
                    onMove = if (!movable) null else ({ by ->
                        val next = controls.toMutableList().apply { add((index + by).coerceIn(0, lastIndex), removeAt(index)) }
                        if (controls.getOrNull(index + by)?.id != FIXED_CONTROL) {
                            onChange(next)
                            save(list!!, control.id)
                        }
                    }),
                    onRemove = null, canRemove = false,
                    trailing = {
                        PlaceButton(control, control.higher, "plus")
                        PlaceButton(control, control.lower, if (control.lower == "hidden") "eye-slash" else "minus")
                    },
                )
            }
        }
    }
    val highlight = LocalHighlight.current?.takeIf { PLAYER_LISTS[it.key] == "controlBar" }
    if (highlight != null) RevealHighlight(scroll, EDITOR_ACTIONS)
    LazyColumn(modifier.ftScrollbar(scroll), scroll, pagePadding(12.dp, 16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        item(EDITOR_ACTIONS) { EditorActions(null, emptyList(), {}, state.isDefault, { actions.run { tell("settings.resetControls") } }, highlight = highlight) }
        group("controlBar", t("Settings.Control Bar.Title"), bar) { bar = it }
        group("playerMenu", t("Settings.Interface Customizer.Player Menu"), menu) { menu = it }
        group(null, t("Settings.Control Bar.Hidden"), state.hidden) {}
    }
}

@Composable
private fun PlaceButton(control: PlacedControl, placement: String?, icon: String) {
    val actions = LocalSettingsScope.current.actions
    if (placement == null) return
    val key = when (placement) { "bar" -> "Move to Control Bar"; "menu" -> "Move to Player Menu"; else -> "Hide" }
    FtIconButton(icon, t("Settings.Control Bar.$key", "control" to control.label), { actions.run { tell("settings.placeControl", PlaceInput(control.id, placement)) } }, iconSize = 21.6.dp)
}

// --- Quick settings

@Immutable
@Serializable
private class QuickSettings(val sections: List<QuickSection>, val available: List<OrderedItem>, val isDefault: Boolean)

@Immutable
@Serializable
private data class QuickSection(val id: String, val label: String, val icon: String? = null, val settings: List<OrderedItem>)

@Serializable
private class ItemInput(val id: String)

@Serializable
private class OrderInput(val order: List<String>)

@Composable
internal fun QuickSettingsCustomizer() {
    val actions = LocalSettingsScope.current.actions
    val state = rememberSlice<QuickSettings>("settings.quickSettings").value ?: return
    val announce = rememberMoveAnnouncer()
    var sections by remember(state) { mutableStateOf(state.sections) }
    // While a section moves, only the sections show, so that it passes them in single steps.
    var movesSection by remember { mutableStateOf(false) }
    val scroll = rememberLazyListState()
    val dragging = rememberReorderableLazyListState(scroll) { from, to ->
        val start = sections.indexOfFirst { "section ${it.id}" == from.key }
        val end = sections.indexOfFirst { "section ${it.id}" == to.key }
        if (start >= 0 && end >= 0) {
            sections = sections.toMutableList().apply { add(end, removeAt(start)) }
            return@rememberReorderableLazyListState
        }
        sections = sections.map { section ->
            val first = section.settings.indexOfFirst { it.id == from.key }
            val last = section.settings.indexOfFirst { it.id == to.key }
            if (first < 0 || last < 0) section else section.copy(settings = section.settings.toMutableList().apply { add(last, removeAt(first)) })
        }
    }
    val restore = { sections = state.sections }
    fun saveSections(id: String) {
        val order = sections.map { it.id }
        if (order == state.sections.map { it.id }) return
        val label = sections[order.indexOf(id)].label
        actions.run(restore) {
            tell("settings.moveQuickSection", OrderInput(order))
            announce(label, order.indexOf(id), order.size)
        }
    }
    fun saveSettings(section: String, id: String) {
        val order = sections.first { it.id == section }.settings
        if (order == state.sections.first { it.id == section }.settings) return
        val index = order.indexOfFirst { it.id == id }
        actions.run(restore) {
            tell("settings.moveQuickSetting", MoveInput(id = id, order = order.map { it.id }))
            announce(order[index].label, index, order.size)
        }
    }
    // The handles keep the callbacks that they began with, from before the last move.
    val dropSection by rememberUpdatedState { id: String -> saveSections(id) }
    val dropSetting by rememberUpdatedState { list: String, id: String -> saveSettings(list, id) }
    val highlight = LocalHighlight.current?.takeIf { it.key == "quickSettings" }
    if (highlight != null) RevealHighlight(scroll, EDITOR_ACTIONS)
    Customizer({ QuickSettingsPreview(it) }) { modifier -> LazyColumn(modifier.ftScrollbar(scroll), scroll, pagePadding(12.dp, 16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        item(EDITOR_ACTIONS) {
            EditorActions(
                t("Settings.Quick Settings.Add Setting"), state.available, { actions.run { tell("settings.addQuickSetting", ItemInput(it)) } },
                state.isDefault, { actions.run { tell("settings.resetQuickSettings") } }, searchable = true, setting = "quickSettings", highlight = highlight,
            )
        }
        sections.forEachIndexed { sectionIndex, section ->
            item("section ${section.id}", "section") {
                ReorderableItem(dragging, "section ${section.id}", Modifier.widthIn(max = 720.dp).padding(top = if (sectionIndex == 0) 0.dp else 14.dp)) { isDragging ->
                    OrderRow(
                        OrderedItem(section.id, section.label, section.icon), isFirst = true, isLast = movesSection, isDragging,
                        handle = { handle -> handle.draggableHandle(onDragStarted = { movesSection = true }, onDragStopped = { movesSection = false; dropSection(section.id) }) },
                        onMove = { by ->
                            val target = sectionIndex + by
                            if (target in sections.indices) {
                                sections = sections.toMutableList().apply { add(target, removeAt(sectionIndex)) }
                                saveSections(section.id)
                            }
                        },
                        onRemove = null, canRemove = false, canMoveUp = sectionIndex > 0, canMoveDown = sectionIndex < sections.lastIndex, heads = true, inset = 8.dp,
                    )
                }
            }
            if (movesSection) return@forEachIndexed
            itemsIndexed(section.settings, { _, setting -> setting.id }, { _, _ -> "setting" }) { index, setting ->
                ReorderableItem(dragging, setting.id, Modifier.widthIn(max = 720.dp)) { isDragging ->
                    OrderRow(
                        setting, false, index == section.settings.lastIndex, isDragging, canMoveUp = index > 0, inset = 8.dp,
                        handle = { handle -> handle.draggableHandle(onDragStopped = { dropSetting(section.id, setting.id) }) },
                        onMove = { by ->
                            val target = index + by
                            if (target in section.settings.indices) {
                                sections = sections.map { if (it.id == section.id) it.copy(settings = it.settings.toMutableList().apply { add(target, removeAt(index)) }) else it }
                                saveSettings(section.id, setting.id)
                            }
                        },
                        onRemove = { actions.run { tell("settings.removeQuickSetting", ItemInput(setting.id)) } },
                    )
                }
            }
        }
    } }
}
