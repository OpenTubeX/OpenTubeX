package org.opentubex.app.settings

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min
import androidx.compose.ui.unit.sp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t
import org.opentubex.app.design.*

/** Something in the list that a page is. Those [inCard] that follow each other share one card. */
@Immutable
internal class PageItem(
    val key: String,
    val type: String,
    val inCard: Boolean,
    val isPinned: Boolean = false,
    /** The room it needs above and below it where it starts or ends a card, beyond its own. */
    val edges: PaddingValues? = null,
    /** The room on both of its sides in a card. */
    val inset: Dp = CARD_PADDING,
    val content: @Composable () -> Unit,
)

/** Puts a page together. Items with nothing to show are not added, so cards never have empty parts. */
internal class PageItems {
    val items = ArrayList<PageItem>()
    private var needsDivider = false

    fun title(section: String, title: String, icon: String?, hue: Float) {
        needsDivider = false
        items += PageItem(SECTION + section, "title", inCard = false) { SectionTitle(title, icon, hue) }
    }

    /** Outside of any card. */
    fun plain(key: String, type: String = key, content: @Composable () -> Unit) {
        needsDivider = false
        items += PageItem(key, type, inCard = false, content = content)
    }

    /** Stays above the list. */
    fun pinned(key: String, content: @Composable () -> Unit) {
        items += PageItem(key, key, inCard = false, isPinned = true, content = content)
    }

    /** A part of the card, below a line where a row comes before it. */
    fun card(key: String, type: String = key, divided: Boolean = true, edges: PaddingValues? = null, inset: Dp = CARD_PADDING, content: @Composable () -> Unit) {
        val divider = divided && needsDivider
        needsDivider = divided
        items += PageItem(key, type, inCard = true, edges = edges, inset = inset) { DividedItem(divider, content) }
    }

    fun row(row: SettingsRow, content: @Composable () -> Unit = { RowContent(row) }) {
        val followsRows = needsDivider
        val divided = row.placement == null && row.control !in LOOSE_CONTROLS && (row.control != "button" || row.settingId != null)
        // Rows of a list bring their room with them.
        val edges = when {
            row.control == "storage-item" -> PaddingValues(top = 10.dp, bottom = 6.dp)
            divided -> null
            row.control == "button" -> PaddingValues(top = 13.dp, bottom = 21.dp)
            row.control == "switch" -> PaddingValues(vertical = 10.dp)
            row.control == "select" && row.placement == "centered" -> PaddingValues(bottom = 16.dp)
            // This one has no room of its own.
            row.id == "thumbnailAutomaticHint" -> PaddingValues(top = 14.dp, bottom = 6.dp)
            row.control == "info" -> TEXT_EDGES
            // The label of its first field rises into the room above it.
            row.control in FIELDS -> PaddingValues(top = 16.dp, bottom = 8.dp)
            else -> null
        }
        card(row.id, row.control, divided, edges, inset = if (row.control == "storage-item") 0.dp else if (row.warningKey != null) 14.dp else CARD_PADDING) {
            // What follows the rows is a block of its own.
            val space = if (!followsRows) 0.dp else if (row.control == "button" && !divided) 2.dp + 16.dp * Otx.density else if (row.control.endsWith("tags")) 8.dp * Otx.density else if (row.control in FIELDS) 2.dp + 8.dp * Otx.density else 0.dp
            Box(Modifier.padding(top = space).marksSeen(row.settingId, row.isNew)) { content() }
        }
    }

    fun gap(key: String) = plain("gap $key", "gap") { Box(Modifier.size(20.dp * Otx.density)) }
}

/** Text that starts or ends a card keeps as much distance from its edge as a control does. */
private val TEXT_EDGES = PaddingValues(vertical = 14.dp)

private val FIELDS = setOf("text", "password", "number", "path")

/** They stand between the rows of a card without lines around them. */
private val LOOSE_CONTROLS = FIELDS + setOf(
    "theme-picker-entry", "checkboxlist", "checkbox-list", "info", "link", "tags", "channel-tags",
    "data-transfer-tile", "tool-status", "button-group", "sync-status", "sync-actions",
)

internal inline fun pageItems(build: PageItems.() -> Unit): List<PageItem> = PageItems().apply(build).items

/** Draws a line above the content, unless it turns out to have nothing to show. */
@Composable
private fun DividedItem(divided: Boolean, content: @Composable () -> Unit) = Layout(
    {
        Box { content() }
        if (divided) HorizontalDivider(thickness = lineWidth(), color = Otx.colors.divider)
    },
    Modifier.fillMaxWidth(),
) { measurables, constraints ->
    val body = measurables[0].measure(constraints.copy(minHeight = 0))
    val line = if (body.height == 0) null else measurables.getOrNull(1)?.measure(constraints.copy(minHeight = 0))
    val top = line?.height ?: 0
    layout(constraints.maxWidth, body.height + top) {
        line?.placeRelative(0, 0)
        body.placeRelative(0, top)
    }
}

/** Whether rows have no room for a control beside their text. */
internal val LocalCompactRows = staticCompositionLocalOf { true }

/** The content of a path below the menu. */
@Composable
internal fun SettingsPageContent(tree: SettingsTree, path: SettingsPath) {
    val place = LocalSettingsScope.current.place
    // The page that leaves shows for a moment longer, and must not take what the next one points out.
    CompositionLocalProvider(LocalHighlight provides place.highlight.takeIf { path == place.path }) {
        val isWhole = isHighlighted(WHOLE_PAGE)
        Box(Modifier.fillMaxSize().highlight(isWhole, gap = (-8).dp, radius = 12.dp)) { PathPage(tree, path) }
        if (isWhole) RevealHighlight()
    }
}

@Composable
private fun PathPage(tree: SettingsTree, path: SettingsPath) {
    val category = tree.category(path.category) ?: return
    val hiddenTabs = SettingsPages.states?.hiddenTabs.orEmpty()
    val tabs = category.visibleTabs(hiddenTabs)
    val open = path.subpages.lastOrNull()
    val tab = tabs.find { it.id == path.tab } ?: return TabList(category, tabs)
    if (open == null) {
        val items = CustomTabs["${category.id}/${tab.id}"]?.invoke(tab, category.hue) ?: treeItems(tab.sections, category.hue)
        val place = LocalSettingsScope.current.place
        Column(Modifier.fillMaxSize()) {
            // It stays in view above the scrolling rows.
            if (tabs.size > 1 && category.id !in place.listsTabs) {
                BoxWithConstraints(Modifier.fillMaxWidth()) {
                    val margin = pageMargin
                    val width = maxWidth - margin * 2
                    FtSegmentedTabs(
                        tabs.map { Tab(it.id, t(it.labelKey.orEmpty()), it.icon) }, tab.id, place::openTab, Modifier.padding(start = margin, top = margin, end = margin).background(Otx.colors.card, Otx.shapes.corner(24.dp)),
                        stacked = stacksTabs(tabs.size, width), textStyle = tabTextStyle(width),
                    )
                }
            }
            val (pinned, listed) = items.partition { it.isPinned }
            for (item in pinned) BoxWithConstraints(Modifier.fillMaxWidth(), Alignment.TopCenter) {
                Box(Modifier.padding(start = pageMargin, top = 12.dp, end = pageMargin).widthIn(max = cardWidth(maxWidth - pageMargin * 2))) { item.content() }
            }
            PageList(
                path,
                pageItems {
                    if (SettingsPages.marks.hasOwnSettings) plain("own settings") { Notice(t("Profile.Own Settings Notice", "profile" to SettingsPages.marks.profile), "circle-user", Modifier.padding(bottom = 16.dp)) }
                    this.items += listed
                },
            )
        }
        return
    }
    CustomSubpages[open.id]?.let { return it.content(open) }
    val subpage = tree.subpage(tab, path.subpages) ?: return
    PageList(path, treeItems(subpage.sections, category.hue), ownMargin = 20.dp)
}

internal fun SettingsTree.subpage(tab: SettingsTree.Tab, path: List<OpenSubpage>): SettingsTree.Subpage? {
    var sections = tab.sections
    var found: SettingsTree.Subpage? = null
    for (step in path) {
        found = sections.asSequence().flatMap { it.rows }.flatMap { it.subpages }.find { it.id == step.id } ?: return null
        sections = found.sections
    }
    return found
}

/** The title and icon of an open subpage. */
internal fun subpageDefinition(category: SettingsTree.Category, path: SettingsPath, index: Int): Pair<String, String?>? {
    val open = path.subpages[index]
    CustomSubpages[open.id]?.let { custom -> custom.titleKey?.let { return t(it) to custom.icon } }
    val tab = category.tabs.find { it.id == path.tab } ?: return null
    return SettingsTree.loaded?.subpage(tab, path.subpages.take(index + 1))?.let { t(it.titleKey) to it.icon }
}

/** The space around the content of a page, which is larger beside the menu. */
internal val pageMargin: Dp @Composable get() = if (LocalSettingsScope.current.place.isOnePane) 14.dp else 20.dp

/** The most that a card takes, so that names stay close to their controls. */
private fun cardWidth(page: Dp): Dp = (page * 0.8f).coerceIn(720.dp, 900.dp)

/** A list of settings, which fills its place and points out the row that a search or link leads to. */
@Composable
internal fun PageList(path: SettingsPath, items: List<PageItem>, ownMargin: Dp? = null) = BoxWithConstraints(Modifier.fillMaxSize().imePadding(), Alignment.TopCenter) {
    val state = rememberScroll(path)
    val margin = ownMargin ?: pageMargin
    val page = maxWidth - margin * 2
    val width = min(page, cardWidth(page))
    val side = (maxWidth - width) / 2
    val advanced = remember { mutableStateListOf<String>() }

    val highlight = LocalHighlight.current?.key
    val isShown = items.any { it.key == highlight }
    // It can be among the advanced options of a section, which open first.
    val closed = if (highlight == null || isShown) null else items.find { it.type == "advanced" && highlight in it.key.split(' ') }?.key
    LaunchedEffect(closed) {
        if (closed == null) return@LaunchedEffect
        advanced += closed
        // They open once the list shows them.
        state.scrollToItem(items.indexOfFirst { it.key == closed })
    }
    RevealHighlight(state, highlight.takeIf { isShown })
    CompositionLocalProvider(LocalCompactRows provides (width - CARD_PADDING * 2 <= 560.dp), LocalOpenAdvanced provides advanced) {
        LazyColumn(
            Modifier.fillMaxSize().ftScrollbar(state), state,
            PaddingValues(start = side, top = margin, end = side, bottom = 20.dp + LocalPageInsets.current.calculateBottomPadding()),
        ) {
            items.forEachIndexed { index, item ->
                item(item.key, item.type) {
                    val isHighlighted = highlight == item.key
                    if (!item.inCard) {
                        Box(Modifier.highlight(isHighlighted).fillMaxWidth(), Alignment.Center) { item.content() }
                    } else {
                        val isFirst = items.getOrNull(index - 1)?.inCard != true
                        val isLast = items.getOrNull(index + 1)?.inCard != true
                        val shape = cardShape(isFirst, isLast)
                        val top = if (isFirst) item.edges?.calculateTopPadding() ?: 0.dp else 0.dp
                        val bottom = if (isLast) item.edges?.calculateBottomPadding() ?: 0.dp else 0.dp
                        // Around the whole row, a little past its icon and control.
                        val margin = min(item.inset, CARD_PADDING - 8.dp)
                        Box(
                            Modifier.fillMaxWidth().background(Otx.colors.section, shape).padding(margin, top, margin, bottom)
                                .highlight(isHighlighted, gap = (-2).dp, radius = 12.dp).padding(horizontal = item.inset - margin),
                        ) { item.content() }
                    }
                }
            }
        }
    }
}

internal val CARD_PADDING = 20.dp
internal val LocalOpenAdvanced = staticCompositionLocalOf<MutableList<String>> { error("Outside a page") }

@Composable
internal fun cardShape(isFirst: Boolean, isLast: Boolean): Shape {
    val corner = 20.dp * Otx.shapes.roundness
    val top = if (isFirst) corner else 0.dp
    val bottom = if (isLast) corner else 0.dp
    return remember(top, bottom) { RoundedCornerShape(top, top, bottom, bottom) }
}

// --- Parts of a page

@Composable
internal fun SectionTitle(title: String, icon: String?, hue: Float) {
    // The icon is a part of the first line, so that a title that wraps stays centered below it.
    val room = with(LocalDensity.current) { Placeholder(48.dp.toSp(), 36.dp.toSp(), PlaceholderVerticalAlign.TextCenter) }
    Text(
        buildAnnotatedString {
            if (icon != null) {
                appendInlineContent("icon", " ")
                append(' ')
            }
            append(title)
        },
        Modifier.padding(horizontal = 16.dp).padding(bottom = 20.dp * Otx.density).semantics { heading() }, Otx.colors.title, textAlign = TextAlign.Center, style = Otx.type.sectionTitle,
        inlineContent = mapOf("icon" to InlineTextContent(room) { HueIcon(icon, hue, size = 36.dp, shape = Otx.shapes.medium, iconSize = 26.4.dp) }),
    )
}

@Composable
internal fun Hint(text: String, modifier: Modifier = Modifier) = Hint(AnnotatedString(text), modifier)

@Composable
internal fun Hint(text: AnnotatedString, modifier: Modifier = Modifier, color: Color = Otx.colors.textSecondary, align: TextAlign = TextAlign.Center, style: TextStyle = Otx.type.plain) =
    Text(text, modifier.fillMaxWidth().padding(vertical = 12.dp * Otx.density), color, textAlign = align, style = style)

/** Something to know before using what is below. */
@Composable
internal fun Notice(text: String, icon: String = "triangle-exclamation", modifier: Modifier = Modifier) = Row(
    modifier.widthIn(max = 680.dp).fillMaxWidth().background(Otx.colors.token("settings-notice", Otx.colors.cardInset), Otx.shapes.large).padding(horizontal = 16.dp, vertical = 12.dp),
    Arrangement.spacedBy(12.dp),
) {
    FtIcon(icon, null, Modifier.padding(top = 2.dp).size(20.dp), Otx.colors.notice)
    Text(text, Modifier.weight(1f), style = Otx.type.body)
}

@Composable
internal fun GroupHeading(title: String, help: String?, space: Dp = 12.dp) = Row(
    Modifier.fillMaxWidth().padding(top = 28.dp * Otx.density, bottom = space * Otx.density).semantics { heading() },
    Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
    Alignment.CenterVertically,
) {
    Text(title, Modifier.weight(1f, fill = false), textAlign = TextAlign.Center, style = Otx.type.rowTitle.copy(fontWeight = FontWeight.SemiBold))
    if (help != null) FtHelp(help)
}

/** The name of a program that the rows below are about. */
@Composable
private fun ToolHeading(name: String) = Row(
    Modifier.widthIn(max = TOOL_WIDTH).fillMaxWidth().padding(start = 14.dp, top = 10.dp + 8.dp * Otx.density, end = 14.dp, bottom = 6.dp).semantics { heading() },
    Arrangement.spacedBy(8.dp),
    Alignment.CenterVertically,
) {
    FtIcon(if (name == "yt-dlp") "download" else "file-video", null, Modifier.size(21.6.dp), Otx.colors.accent)
    Text(name, style = Otx.type.rowTitle.copy(fontSize = 18.sp, fontWeight = FontWeight.Bold))
}

/** What the settings of a program take on wide pages. */
internal val TOOL_WIDTH = 480.dp

/** The switch that shows settings or details that few need. */
@Composable
internal fun DisclosureToggle(title: String, isOpen: Boolean, onToggle: () -> Unit) {
    val turn by animateFloatAsState(if (isOpen) 180f else 0f, OtxMotion.defaultSpatial())
    Row(
        Modifier.padding(top = 8.dp).clip(Otx.shapes.small).clickable(role = Role.Button, onClick = onToggle).disclosure(isOpen, onToggle).heightIn(min = 48.dp).padding(start = 8.dp, end = 12.dp),
        Arrangement.spacedBy(8.dp),
        Alignment.CenterVertically,
    ) {
        FtIcon("angle-down", null, Modifier.size(21.6.dp).rotate(turn), Otx.colors.textSecondary)
        Text(title, color = Otx.colors.textSecondary, style = Otx.type.supporting)
    }
}

/** Tells screen readers whether something is open that this shows and hides. */
internal fun Modifier.disclosure(isOpen: Boolean, onToggle: () -> Unit): Modifier = semantics {
    if (isOpen) collapse { onToggle(); true } else expand { onToggle(); true }
}

// --- Pages from the tree

/** The items of a tab or subpage as the tree describes it. */
@Composable
internal fun treeItems(sections: List<SettingsTree.Section>, hue: Float): List<PageItem> {
    val states = SettingsPages.states ?: return emptyList()
    val open = remember { mutableStateListOf<String>() }
    val noticeEdge = 8.dp * Otx.density
    return pageItems {
        for (section in sections) {
            if (section.id in states.hiddenSections) continue
            if (items.isNotEmpty()) gap(section.id)
            section(section, states, hue, noticeEdge, open)
        }
    }
}

private fun PageItems.section(section: SettingsTree.Section, states: RowStates, hue: Float, noticeEdge: Dp, openGroups: MutableList<String>) {
    if (!section.hideTitle && section.titleKey != null) {
        title(section.id, t(section.titleKey) + section.titleSuffixKey?.let { " ${t(it)}" }.orEmpty(), section.icon, hue)
    }
    if (section.id !in states.unnoticed) {
        section.noticeKeys.forEachIndexed { index, key ->
            card("notice ${section.id} $index", "notice", divided = false, edges = PaddingValues(top = 10.dp + noticeEdge), inset = 12.dp) { Notice(t(key, "profile" to SettingsPages.marks.profile), modifier = Modifier.padding(bottom = 2.dp + noticeEdge)) }
        }
    }
    (section.introKeys + section.hintKeys).forEachIndexed { index, key -> card("intro ${section.id} $index", "hint", divided = false, edges = TEXT_EDGES) {
            // The only one with several sentences to read.
            if (section.id == "diagnostics") Hint(AnnotatedString(t(key)), color = Otx.colors.text, align = TextAlign.Start, style = Otx.type.plain.copy(lineHeight = 24.sp))
            else Hint(t(key))
        }
    }

    val rows = section.rows.filter { it.id !in states.hidden && isShown(it) }
    val (advanced, basic) = rows.partition { it.advanced }
    grouped(section.id, basic)
    SectionFooters[section.id]?.takeIf { Settings.get(it.setting, false) }?.let { footer -> card("footer ${section.id}", divided = false) { footer.content() } }
    if (advanced.isNotEmpty()) {
        val key = "advanced ${section.id} ${advanced.joinToString(" ") { it.id }}"
        val isOpen = key in openGroups
        card(key, "advanced", divided = false) {
            // A search opens it as well.
            val requested = LocalOpenAdvanced.current
            LaunchedEffect(key in requested) { if (requested.remove(key) && key !in openGroups) openGroups += key }
            // Closed, it ends the card.
            Box(Modifier.padding(top = 8.dp, bottom = if (isOpen) 0.dp else 16.dp)) { DisclosureToggle(t("Settings.Advanced Options"), isOpen) { if (!openGroups.remove(key)) openGroups += key } }
        }
        if (isOpen) grouped("${section.id} advanced", advanced)
    }
    section.relatedSettingsTopic?.let { topic -> card("related $topic", "related", divided = false) { RelatedSettings(topic, followsText = rows.lastOrNull()?.let { it.control == "checkboxlist" || it.hintKey != null } == true) } }
}

private fun PageItems.grouped(section: String, rows: List<SettingsRow>) {
    var group: String? = null
    for (row in rows) {
        val title = row.groupTitleKey ?: row.groupTitle
        if (title != group && title != null) {
            if (row.groupTitle != null) card("group $section ${row.id}", "tool", divided = false, edges = PaddingValues(top = 8.dp)) { ToolHeading(row.groupTitle) }
            else card("group $section ${row.id}", "group", divided = false) { GroupHeading(t(title), row.groupTooltipKey?.let { t(it) }, if (row.placement == "field") 8.dp else 12.dp) }
        }
        group = title
        row(row)
        row.relatedSettingsTopicAfter?.let { topic -> card("related $topic", "related", divided = false) { RelatedSettings(topic, endsCard = row === rows.last()) } }
    }
}

// --- Related settings

@Serializable
private data class RelatedInput(val topic: String, val phoneLayout: Boolean, val tabletLayout: Boolean)

/**
 * Links to settings elsewhere that belong to the same topic.
 *
 * @param followsText whether they share the room that the checkboxes or the hint above them have at their end
 */
@Composable
private fun RelatedSettings(topic: String, endsCard: Boolean = true, followsText: Boolean = false) {
    val window = Otx.window
    val matches by rememberCall<RelatedInput, List<SettingMatch>>("settings.related", RelatedInput(topic, window.isPhone, window.isTablet))
    val links = matches.orEmpty().ifEmpty { return }
    val label = Otx.colors.text
    val place = LocalSettingsScope.current.place
    FlowRow(
        Modifier.fillMaxWidth().padding(top = 2.dp + if (followsText) 0.dp else 16.dp * Otx.density, bottom = if (endsCard) 16.dp * Otx.density else 0.dp), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically,
    ) {
        Text(t("Settings.Related Settings"), Modifier.semantics { heading() }, Otx.colors.textSecondary, style = Otx.type.supporting)
        for (link in links) {
            val interactions = remember { MutableInteractionSource() }
            Row(
                Modifier.pressSurface(
                    interactions,
                    PressStyle(
                        Color.Transparent, label.copy(alpha = 0.08f), label.copy(alpha = 0.12f), radius = 8.dp * Otx.shapes.roundness,
                        border = Otx.colors.textSecondary.copy(alpha = 0.65f), focus = Otx.colors.primary, focusContrast = Otx.colors.focusContrast,
                    ),
                ).clickable(interactions, null, role = Role.Button) { place.open(link) }.heightIn(min = 32.dp).padding(start = 9.dp, end = 13.dp, top = 5.dp, bottom = 5.dp),
                Arrangement.spacedBy(6.dp),
                Alignment.CenterVertically,
            ) {
                FtIcon("arrow-right", null, Modifier.size(21.6.dp), Otx.colors.textSecondary)
                val location = SpanStyle(Otx.colors.textSecondary)
                Text(
                    buildAnnotatedString {
                        append(link.label)
                        withStyle(location) { append(" · ${link.location}") }
                    },
                    Modifier.weight(1f, fill = false).padding(vertical = 1.dp), style = Otx.type.supporting,
                )
            }
        }
    }
}
