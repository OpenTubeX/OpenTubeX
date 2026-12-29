package org.opentubex.app.settings

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.ProvideTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.core.tCount
import org.opentubex.app.design.*
import org.opentubex.app.design.FtButtonIcon
import org.opentubex.app.shell.overlays.promptInset

@Serializable
private class ExportInput(val kind: String, val format: String? = null)

@Serializable
private class FilesInput(val kind: String, val files: List<PickedFile>)

@Serializable
internal class FileInput(val file: PickedFile)

@Serializable
internal class SectionsInput(val sections: List<String>)

@Serializable
private class TypesInput(val types: List<String>)

@Immutable
@Serializable
internal class DataSection(val value: String, val label: String)

@Immutable
@Serializable
internal class OpenBackup(
    val name: String,
    val sections: List<DataSection>,
    val preview: List<ImportPreview> = emptyList(),
    val separateProfiles: Int = 0,
    /** Whether an interrupted import can start again. One of another app goes to the active profile, which may be another one by then. */
    val canRepeat: Boolean = true,
)

@Immutable
@Serializable
private class OpenTakeout(val name: String, val types: List<DataSection>)

@Serializable
private class OpenedArchive(val backup: OpenBackup? = null, val takeout: OpenTakeout? = null)

/** What an import would do with the data of one section. */
@Immutable
@Serializable
internal class ImportPreview(
    val section: String,
    val label: String,
    val unit: String? = null,
    val added: Int = 0,
    val existing: Int = 0,
    val skipped: Int = 0,
    val effect: String = "",
    val failedFiles: Int = 0,
)

/** The archive that an import page is about. The core keeps its content. */
private object OpenArchive {
    var backup by mutableStateOf<OpenBackup?>(null)
        private set
    var backupFile: PickedFile? = null
        private set
    var takeout by mutableStateOf<OpenTakeout?>(null)
    /** Which button waits for its file, so that all of them wait. */
    var busy by mutableStateOf(false)

    fun open(backup: OpenBackup, file: PickedFile) {
        this.backup = backup
        backupFile = file
    }

    fun close() {
        backup = null
        backupFile = null
        takeout = null
        Core.launch("settings.closeImport", NoInput)
    }
}

private const val WRITE_FAILED = "Settings.Data Settings.Unable to write file"

/** Runs one import or export at a time. [failureKey] is what the user hears when the core ended meanwhile. */
private fun SettingsActions.transfer(failureKey: String = "Settings.Data Settings.Unable to read file", action: suspend () -> Unit) {
    if (OpenArchive.busy) return
    OpenArchive.busy = true
    run({ OpenArchive.busy = false }) {
        try {
            action()
        } catch (error: CoreException) {
            throw if (error.isRestart) CoreException(t(failureKey)) else error
        }
        OpenArchive.busy = false
    }
}

private fun SettingsScope.transfer(action: suspend () -> Unit) = actions.transfer(action = action)

/** Goes on with a backup import that the end of the app interrupted. */
internal fun SettingsActions.resumeBackupImport(context: Context) = transfer { BackupImport(context).resume() }

/** Whether what the core has open was imported. Without it, there is nothing to choose from either. */
private fun wasImported(done: Boolean?): Boolean {
    if (done != null) return done
    OpenArchive.close()
    throw CoreException(t("Settings.Data Settings.Unable to read file"))
}

private suspend fun SettingsScope.openBackup() {
    val file = files.open("application/zip", "application/octet-stream", "application/x-zip-compressed") ?: return
    val backup = Core.call<FileInput, OpenBackup?>("settings.openBackup", FileInput(file)) ?: return
    OpenArchive.open(backup, file)
    place.openSubpage("import-backup")
}

private suspend fun SettingsScope.openTakeout() {
    val file = files.open("application/zip", "application/octet-stream", "application/x-zip-compressed") ?: return
    val opened = Core.call<FileInput, OpenedArchive?>("settings.openTakeout", FileInput(file)) ?: return
    if (opened.backup != null) {
        OpenArchive.open(opened.backup, file)
        place.openSubpage("import-backup")
    } else if (opened.takeout != null) {
        OpenArchive.takeout = opened.takeout
        place.openSubpage("import-takeout")
    }
}

private fun SettingsScope.importBackup(context: Context, backup: OpenBackup, sections: Set<String>, open: OpenSubpage) {
    val file = OpenArchive.backupFile ?: return
    transfer {
        val isDone = if (backup.canRepeat) BackupImport(context).start(file, sections)
        else wasImported(Core.call<SectionsInput, Boolean?>("settings.importBackup", SectionsInput(sections.toList())))
        if (isDone) leave(open)
    }
}

// --- The tab

/** Whether a file is being read, imported or written. */
internal val isTransferringData: Boolean get() = OpenArchive.busy

/** Leaves out the exports, for a new installation that has nothing to export yet. */
internal val LocalImportOnly = staticCompositionLocalOf { false }

/** Large tiles for a complete backup and a Takeout, beside each other where there is room. */
@Composable
internal fun DataTiles(row: SettingsRow) = BoxWithConstraints(Modifier.padding(top = 24.dp)) {
    val rows = listOf(row) + SharedActions.getValue(row.id).mapNotNull { SettingsTree.loaded?.row(it) }
    val gaps = Arrangement.spacedBy(12.dp)
    if (maxWidth >= 572.dp) Row(Modifier.height(IntrinsicSize.Max), gaps) { for (tile in rows) DataTile(tile, isNarrow = false, Modifier.weight(1f).fillMaxHeight()) }
    else Column(verticalArrangement = gaps) { for (tile in rows) DataTile(tile, isNarrow = this@BoxWithConstraints.maxWidth <= 440.dp) }
}

@Composable
private fun DataTile(row: SettingsRow, isNarrow: Boolean, modifier: Modifier = Modifier) {
    val scope = LocalSettingsScope.current
    val importOnly = LocalImportOnly.current
    val buttons = @Composable {
        FtButtonGroup(alignment = Alignment.Start, margin = 0.dp) {
            row.buttons.forEachIndexed { index, button ->
                if (importOnly && row.id != "youtubeTakeout" && index == 0) return@forEachIndexed
                val isMain = button.variant == "filled"
                FtButton(
                    {
                        when {
                            row.id == "youtubeTakeout" -> scope.transfer { scope.openTakeout() }
                            index == 0 -> scope.place.openSubpage("export-backup")
                            else -> scope.transfer { scope.openBackup() }
                        }
                    },
                    variant = if (isMain) ButtonVariant.Filled else ButtonVariant.Tonal, tone = if (isMain) Tone.Primary else Tone.Accent, enabled = !OpenArchive.busy,
                ) {
                    button.icon?.let { FtButtonIcon(it) }
                    Text(t(button.labelKey), Modifier.weight(1f, fill = false), textAlign = TextAlign.Center)
                }
            }
        }
    }
    Column(
        modifier.fillMaxWidth().background(Otx.colors.text.copy(alpha = 0.05f), Otx.shapes.large).padding(16.dp),
        Arrangement.spacedBy(12.dp),
    ) {
        Row(Modifier.fillMaxSize(), Arrangement.spacedBy(16.dp)) {
            IconTile(row.icon)
            Column(Modifier.weight(1f).fillMaxHeight()) {
                Text(row.label(), Modifier.semantics { heading() }, style = Otx.type.rowTitle)
                row.description()?.let { Text(it, Modifier.padding(top = 2.dp), Otx.colors.textSecondary, style = Otx.type.supporting) }
                if (row.id == "completeBackup") Text(t("Settings.Data Settings.Import backup formats"), Modifier.padding(top = 4.dp), Otx.colors.textSecondary, style = Otx.type.supporting)
                if (!isNarrow) {
                    // Those of both tiles are in one line.
                    Spacer(Modifier.weight(1f))
                    Box(Modifier.padding(top = 12.dp)) { buttons() }
                }
            }
        }
        // Buttons get the full width on phones, so that a pair fits beside each other.
        if (isNarrow) buttons()
    }
}

/** One kind of data with its import and export. */
@Composable
internal fun DataTransferRow(row: SettingsRow) {
    val scope = LocalSettingsScope.current
    val importOnly = LocalImportOnly.current
    var picksFormat by remember { mutableStateOf(false) }
    fun export(format: String?) = scope.actions.transfer(WRITE_FAILED) { Core.call<ExportInput, FileOffer?>("settings.exportData", ExportInput(row.id, format))?.let { scope.files.save(it) } }
    val buttons = @Composable {
        FtButtonGroup(alignment = Alignment.Start, margin = 0.dp) {
            row.buttons.forEachIndexed { index, button ->
                if (importOnly && index > 0) return@forEachIndexed
                val label = t(button.accessibleLabelKey ?: button.labelKey)
                FtButton(
                    t(button.labelKey),
                    {
                        when {
                            index == 0 -> scope.transfer { scope.files.openSeveral().ifEmpty { null }?.let { tell("settings.importData", FilesInput(row.id, it)) } }
                            row.exportFormats.isEmpty() -> export(null)
                            else -> picksFormat = true
                        }
                    },
                    Modifier.semantics { contentDescription = label }, button.icon, enabled = !OpenArchive.busy,
                )
            }
        }
    }
    if (LocalCompactRows.current) RowFrame(row, marks = null, iconPlace = Alignment.Top, details = { Box(Modifier.padding(top = 8.dp)) { buttons() } })
    else RowFrame(row, marks = null, iconPlace = Alignment.Top, end = buttons)
    if (picksFormat) {
        FtPromptDialog(
            t("Settings.Data Settings.Select Export Type"), { picksFormat = false }, 360.dp, fillsPhones = false,
            buttons = { close -> FtButton(t("Close"), close, Modifier.fillMaxWidth(), "xmark", ButtonVariant.Outlined, size = ButtonSize.Medium) },
        ) { close ->
            Column(Modifier.weight(1f, fill = false).scrollsWithBar().padding(start = promptInset, top = 12.dp, end = promptInset), Arrangement.spacedBy(8.dp)) {
                for (format in row.exportFormats) {
                    val label = "${t(format.labelKey)} ${if (format.suffix.isEmpty()) "" else "(${format.suffix})"}".trim()
                    FtButton(label, { export(format.value); close() }, Modifier.fillMaxWidth(), format.icon, size = ButtonSize.Medium)
                }
            }
        }
    }
}

// --- Backups

/** What to export or import, in the middle of the page while it fits. */
@Composable
private fun SelectionPage(maxWidth: Dp, content: @Composable ColumnScope.() -> Unit) = BoxWithConstraints(Modifier.fillMaxSize().imePadding()) {
    val scroll = rememberScrollState()
    Box(
        Modifier.fillMaxSize().ftScrollbar(scroll).verticalScroll(scroll).heightIn(min = this.maxHeight).padding(LocalPageInsets.current).padding(start = pageMargin, end = pageMargin, bottom = 36.dp).padding(24.dp),
        Alignment.Center,
    ) {
        Column(Modifier.widthIn(max = maxWidth).fillMaxWidth(), Arrangement.spacedBy(16.dp), Alignment.CenterHorizontally) {
            ProvideTextStyle(Otx.type.body.copy(textAlign = TextAlign.Center)) { content() }
            if (OpenArchive.busy) FtLoader(LoaderSize.Inline)
        }
    }
}

/** The boxes line up in the middle, below each other. */
@Composable
private fun SectionChecks(sections: List<DataSection>, chosen: Set<String>, onChange: (Set<String>) -> Unit) = Column(Modifier.width(IntrinsicSize.Max)) {
    for (section in sections) FtCheckbox(section.label, section.value in chosen, { onChange(if (it) chosen + section.value else chosen - section.value) }, enabled = !OpenArchive.busy)
}

@Composable
internal fun ExportBackupPage() {
    val scope = LocalSettingsScope.current
    val options = SettingsTree.loaded?.row("backupSections")?.options.orEmpty().map { DataSection(it.value.text, it.name()) }
    var chosen by remember { mutableStateOf(options.mapTo(LinkedHashSet<String>()) { it.value }.toSet()) }
    SelectionPage(576.dp) {
        Text(t("Settings.Data Settings.Select export data"))
        SectionChecks(options, chosen) { chosen = it }
        FtButton(t("Settings.Data Settings.Export selected data"), {
            scope.actions.transfer(WRITE_FAILED) { Core.call<SectionsInput, FileOffer?>("settings.exportBackup", SectionsInput(options.map { it.value }.filter(chosen::contains)))?.let { scope.files.save(it) } }
        }, Modifier.padding(5.dp), "export", enabled = chosen.isNotEmpty() && !OpenArchive.busy)
    }
}

@Composable
internal fun ImportBackupPage(open: OpenSubpage) {
    val scope = LocalSettingsScope.current
    val backup = OpenArchive.backup
    // Without a file there is nothing to show, such as after the process ended.
    if (backup == null) return FtStatusMessage(t("Settings.Data Settings.Select backup data"), icon = "box-archive") {
        FtButton(t("Settings.Data Settings.Import backup"), { scope.transfer { scope.openBackup() } }, icon = "import")
    }
    DisposableEffect(Unit) { onDispose { if (scope.place.path.subpages.none { it.id == open.id }) OpenArchive.close() } }
    val context = LocalContext.current.applicationContext
    var chosen by remember(backup) { mutableStateOf(backup.sections.mapTo(LinkedHashSet<String>()) { it.value }.toSet()) }
    SelectionPage(768.dp) {
        Text(backup.name)
        Text(t("Settings.Data Settings.Select backup data"))
        SectionChecks(backup.sections, chosen) { chosen = it }
        PreviewCards(backup.preview.filter { it.section in chosen })
        if (backup.separateProfiles > 0) {
            Text(tCount("Settings.Data Settings.Backup separate profile data", backup.separateProfiles.toLong()), Modifier.padding(24.dp, 4.dp, 24.dp, 16.dp), Otx.colors.textSecondary, style = LocalTextStyle.current.merge(Otx.type.supporting))
        }
        if (chosen.isNotEmpty()) FtButton(t("Settings.Data Settings.Import selected data"), {
            scope.importBackup(context, backup, chosen, open)
        }, Modifier.padding(5.dp), "import", enabled = !OpenArchive.busy)
    }
}

/** Only the chosen parts of a Takeout are read, as they can be large. So the preview comes before the import. */
@Composable
internal fun ImportTakeoutPage(open: OpenSubpage) {
    val scope = LocalSettingsScope.current
    val takeout = OpenArchive.takeout
    if (takeout == null) return FtStatusMessage(t("Settings.Data Settings.Select Takeout data"), icon = "box-archive") {
        FtButton(t("Settings.Data Settings.Import YouTube Takeout ZIP"), { scope.transfer { scope.openTakeout() } }, icon = "import")
    }
    DisposableEffect(Unit) { onDispose { if (scope.place.path.subpages.none { it.id == open.id }) OpenArchive.close() } }
    var chosen by remember(takeout) { mutableStateOf(takeout.types.mapTo(LinkedHashSet<String>()) { it.value }.toSet()) }
    var previews by remember(takeout) { mutableStateOf<Map<String, List<ImportPreview>>>(emptyMap()) }
    val isPreviewed = chosen.isNotEmpty() && chosen.all(previews::containsKey)
    SelectionPage(768.dp) {
        Text(takeout.name)
        Text(t("Settings.Data Settings.Select Takeout data"))
        SectionChecks(takeout.types, chosen) { chosen = it }
        PreviewCards(previews.filterKeys(chosen::contains).values.flatten())
        if (isPreviewed) {
            FtButton(t("Settings.Data Settings.Import selected data"), {
                scope.transfer { if (wasImported(Core.call<TypesInput, Boolean?>("settings.importTakeout", TypesInput(chosen.toList())))) scope.leave(open) }
            }, Modifier.padding(5.dp), "import", enabled = !OpenArchive.busy)
        } else if (chosen.isNotEmpty()) {
            FtButton(t("Settings.Data Settings.Import Preview.Title"), {
                scope.transfer {
                    val types = chosen.toList()
                    Core.call<TypesInput, List<ImportPreview>?>("settings.previewTakeout", TypesInput(types))?.let { found -> previews = previews + types.associateWith { type -> found.filter { it.section == type } } }
                }
            }, Modifier.padding(5.dp), "eye", enabled = !OpenArchive.busy)
        }
    }
}

/** Goes back, unless the user already did. */
internal fun SettingsScope.leave(open: OpenSubpage) {
    if (place.path.subpages.lastOrNull()?.id == open.id) place.back()
}

internal fun SettingsPlace.pathOf(open: OpenSubpage): SettingsPath =
    path.copy(subpages = path.subpages.takeWhile { it != open } + open)

@Composable
private fun PreviewCards(previews: List<ImportPreview>) {
    if (previews.isEmpty()) return
    Text(t("Settings.Data Settings.Import Preview.Title"), Modifier.semantics { heading() }, style = LocalTextStyle.current.merge(Otx.type.rowTitle.copy(fontSize = 18.72.sp, lineHeight = 24.6.sp, fontWeight = FontWeight.Bold)))
    FlowRow(Modifier.fillMaxWidth(), Arrangement.spacedBy(16.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(16.dp)) {
        for (preview in previews) {
            Column(Modifier.widthIn(min = 288.dp).weight(1f).background(Otx.colors.cardInset, Otx.shapes.large).padding(16.dp), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
                Text(listOfNotNull(preview.label, preview.unit?.let { "($it)" }).joinToString(" "), Modifier.semantics { heading() }, style = LocalTextStyle.current.copy(fontWeight = FontWeight.Bold))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterHorizontally), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    for ((label, count) in listOf("New" to preview.added, "Existing" to preview.existing, "Skipped" to preview.skipped)) {
                        if (label != "Skipped" || count > 0) Text(t("Settings.Data Settings.Import Preview.$label", "count" to count), fontWeight = FontWeight.Bold)
                    }
                }
                val detail = LocalTextStyle.current.merge(Otx.type.supporting)
                if (preview.effect.isNotEmpty()) Text(preview.effect, color = Otx.colors.textSecondary, style = detail)
                if (preview.failedFiles > 0) Text(t("Settings.Data Settings.Import Preview.Unreadable files", "count" to preview.failedFiles), color = Otx.colors.textSecondary, style = detail)
            }
        }
    }
}
