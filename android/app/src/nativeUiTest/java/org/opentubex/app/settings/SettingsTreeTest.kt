package org.opentubex.app.settings

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The controls that `RowContent` and `DetailContent` draw themselves. */
private val COMMON_CONTROLS = setOf(
    "switch", "select", "preset", "multiselect", "slider", "text", "password", "number", "path", "button", "link", "info", "chips", "checkboxlist", "checkbox-list", "subpage",
)

/** Subpages and tabs that arrange their rows themselves, so that no common page draws them. */
private val DRAWN_ELSEWHERE = setOf(
    "ordered-list", "placement-list", "speed-list", "theme-mode-picker", "accent-swatches", "theme-gallery", "app-icon-grid", "rss-feed-list", "channel-preferences-list",
    "saved-channel-list", "download-template-editor", "automatic-download-rules", "import-preview", "sync-auth-tabs", "sync-status", "sync-actions", "sync-activity", "sync-devices",
)

class SettingsTreeTest {
    private val tree = SettingsTree.parse(File("src/nativeUi/res/raw/settings_tree.json").readText())

    /** Every row with whether the page that has it is drawn from the tree. */
    private fun rows(): List<Pair<SettingsRow, Boolean>> {
        fun SettingsTree.Section.walk(common: Boolean): List<Pair<SettingsRow, Boolean>> = rows.flatMap { row ->
            // A custom row draws what belongs to it.
            listOf(row to common) + row.details.filter { row.id !in CustomRows }.map { it to common } +
                row.subpages.flatMap { page -> page.sections.flatMap { it.walk(page.id !in CustomSubpages) } }
        }
        return tree.categories.flatMap { category -> category.tabs.flatMap { tab -> tab.sections.flatMap { it.walk("${category.id}/${tab.id}" !in CustomTabs) } } }
    }

    @Test
    fun `every row has a control that draws it`() {
        for ((row, isCommon) in rows()) {
            val known = row.control in COMMON_CONTROLS || row.control in CustomControls || row.id in CustomRows
            if (isCommon) assertTrue("${row.id} needs a control ${row.control}", known)
            else assertTrue("${row.id} has an unknown control ${row.control}", known || row.control in DRAWN_ELSEWHERE)
        }
    }

    @Test
    fun `every button does something`() {
        for ((row, isCommon) in rows()) {
            if (!isCommon || row.control != "button" || row.id in CustomRows || !isShownWithoutState(row)) continue
            assertTrue("${row.id} does nothing", row.id in RowActions || row.subpages.isNotEmpty())
        }
    }

    // A row that the app folds into another one.
    private fun isShownWithoutState(row: SettingsRow) = row.id !in SharedRows

    @Test
    fun `custom rows, tabs and pages belong to the tree`() {
        val ids = rows().mapTo(HashSet()) { it.first.id }
        for (id in CustomRows.keys + RowActions.keys + SharedRows.keys) assertTrue("No row $id", id in ids)
        for (path in CustomTabs.keys) assertTrue("No tab $path", tree.categories.any { category -> category.tabs.any { "${category.id}/${it.id}" == path } })
        val pages = rows().flatMap { it.first.subpages }.mapTo(HashSet()) { it.id }
        for ((id, page) in CustomSubpages) assertTrue("No page $id", id in pages || page.titleKey != null)
    }

    @Test
    fun `options keep the type of their value`() {
        assertEquals("1080", tree.row("meteredNetworkQualityLimit")!!.options.first { it.value.content == "1080" }.value.content)
        assertTrue(tree.row("defaultCaptionSettings.fontOpacity")!!.options.any { it.value.content == "0.5" && !it.value.isString })
        assertNotNull(tree.row("showSkipSilenceButton:enableSkipSilenceByDefault"))
        assertEquals("Off", tree.row("ytDlpPreloadCount")!!.copy(minValueLabelKey = null).let { if (it.format(0f) == "0") "Off" else "" })
    }

    @Test
    fun `a path follows what the layout and the settings offer`() {
        val narrow = tree.settle(SettingsPath("general", "tabs"), isOnePane = true, setOf("general"), emptySet())
        assertEquals(SettingsPath("general", "tabs"), narrow)
        // Its tabs became a list, so there is no first tab to choose.
        assertEquals(SettingsPath("general"), tree.settle(SettingsPath("general"), isOnePane = true, setOf("general"), emptySet()))
        // The bar has room again, so one of its tabs has to show.
        assertEquals("behavior", tree.settle(SettingsPath("general"), isOnePane = true, emptySet(), emptySet()).tab)
        // A tab that a setting removed gives way to the first one, and its open pages close.
        assertEquals(
            SettingsPath("sync", "sync"),
            tree.settle(SettingsPath("sync", "twitch-account", listOf(OpenSubpage("x"))), isOnePane = true, emptySet(), setOf("sync/twitch-account")),
        )
        assertEquals("general", tree.settle(SettingsPath(), isOnePane = false, emptySet(), emptySet()).category)
        assertEquals(SettingsPath(), tree.settle(SettingsPath(), isOnePane = true, emptySet(), emptySet()))
    }
}
