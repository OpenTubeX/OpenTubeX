package org.opentubex.app.settings

import android.content.ClipboardManager
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.conflate
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t
import org.opentubex.app.design.*
import org.opentubex.app.shell.PromptButton

@Serializable
private class DraftInput(val id: String? = null, val systemIsDark: Boolean)

@Serializable
private class ThemeDraft(val theme: JsonObject, val saved: Boolean, val needsColors: Boolean)

@Serializable
private class SaveThemeInput(val theme: JsonObject, val systemIsDark: Boolean)

@Serializable
private class DraftOnly(val theme: JsonObject)

@Serializable
private class IdInput(val id: String)

@Serializable
private class ImportInput(val uri: String? = null, val text: String? = null)

/** A custom theme while it is edited. It keeps every field that the editor does not show. */
@Stable
private class EditedTheme(theme: JsonObject) {
    private var source by mutableStateOf(theme)
    var name by mutableStateOf("")
    var basedOn by mutableStateOf("")
    var mainColor by mutableStateOf("")
    var secondaryColor by mutableStateOf("")
    var isDark by mutableStateOf(true)
    val colors = mutableStateMapOf<String, String>()
    val blurs = mutableStateMapOf<String, Int>()

    init {
        load(theme)
    }

    val id: String get() = source["id"]?.text.orEmpty()

    fun load(theme: JsonObject) {
        source = theme
        name = theme["name"]?.text.orEmpty()
        basedOn = theme["basedOn"]?.text.orEmpty()
        mainColor = theme["mainColor"]?.text.orEmpty()
        secondaryColor = theme["secondaryColor"]?.text.orEmpty()
        isDark = theme["isDark"]?.isOn == true
        colors.clear()
        (theme["colors"] as? JsonObject)?.forEach { (key, value) -> colors[key] = value.text }
        blurs.clear()
        (theme["blurs"] as? JsonObject)?.forEach { (key, value) -> blurs[key] = value.number?.toInt() ?: 0 }
    }

    fun toJson(): JsonObject = JsonObject(
        source + mapOf(
            "name" to JsonPrimitive(name), "basedOn" to JsonPrimitive(basedOn), "mainColor" to JsonPrimitive(mainColor),
            "secondaryColor" to JsonPrimitive(secondaryColor), "isDark" to JsonPrimitive(isDark),
            // In the order of the file, so that an unchanged theme stays equal.
            "colors" to JsonObject(source["colors"]!!.jsonObject.mapValues { (key, value) -> colors[key]?.let(::JsonPrimitive) ?: value }),
            "blurs" to JsonObject(source["blurs"]!!.jsonObject.mapValues { (key, value) -> blurs[key]?.let(::JsonPrimitive) ?: value }),
        ),
    )
}

/** Makes or changes a custom theme. The whole app shows it meanwhile. */
@Composable
internal fun ThemeEditorPage(id: String?) {
    val scope = LocalSettingsScope.current
    val systemDark = isSystemInDarkTheme()
    val options = rememberThemeOptions().value
    var theme by remember { mutableStateOf<EditedTheme?>(null) }
    var saved by remember { mutableStateOf<JsonObject?>(null) }
    var failed by remember { mutableStateOf(false) }

    /** The colors of the theme that the edited one starts from. */
    suspend fun sourceColors(edited: EditedTheme, options: ThemeEditorOptions): Map<String, String> {
        val dark = if (edited.basedOn == "dynamic") systemDark else options.baseThemes.find { it.value == edited.basedOn }?.isDark != false
        val palette = Themes.resolve(
            ThemeRequest(edited.basedOn, dark, edited.mainColor, edited.secondaryColor, Settings.values["materialSeedColor"]?.text, Settings.values["signalAccentColor"]?.text),
        )
        return options.colors.associate { it.key to palette.colors.token(it.token, Color.Black).toHex() }
    }
    suspend fun copyBase(edited: EditedTheme, options: ThemeEditorOptions) {
        val source = sourceColors(edited, options)
        for (color in options.colors) if (color.editable) edited.colors[color.key] = source.getValue(color.key)
        edited.blurs.keys.toList().forEach { edited.blurs[it] = 0 }
        edited.isDark = if (edited.basedOn == "dynamic") systemDark else options.baseThemes.find { it.value == edited.basedOn }?.isDark != false
    }

    LaunchedEffect(options) {
        if (options == null || theme != null) return@LaunchedEffect
        try {
            theme = untilAnswered {
                val draft = Core.call<DraftInput, ThemeDraft>("settings.themeDraft", DraftInput(id, systemDark))
                val edited = EditedTheme(draft.theme)
                if (draft.needsColors) copyBase(edited, options)
                if (draft.saved) saved = edited.toJson()
                edited
            }
        } catch (error: CoreException) {
            failed = true
        }
    }
    val edited = theme
    if (failed) return FtStatusMessage(t("Settings.Theme Settings.Custom Theme.Unable to Load"), isError = true)
    if (edited == null || options == null) return Box(Modifier.fillMaxSize(), Alignment.Center) { FtLoader() }

    LaunchedEffect(edited) {
        snapshotFlow { edited.toJson() }.conflate().collect { draft ->
            try {
                Themes.preview(Themes.resolve(ThemeRequest("custom:${edited.id}", edited.isDark, customTheme = draft)))
            } catch (error: CoreException) {
                // A color that is just being typed.
            }
            delay(32)
        }
    }
    val session = remember { object { var isOpen = true } }
    DisposableEffect(Unit) {
        onDispose {
            session.isOpen = false
            Themes.preview(null)
        }
    }

    var source by remember { mutableStateOf<Map<String, String>?>(null) }
    LaunchedEffect(edited.basedOn, edited.mainColor, edited.secondaryColor) {
        try {
            source = sourceColors(edited, options)
        } catch (error: CoreException) {
            // Until they are known, the button that restores them stays enabled.
            source = null
        }
    }
    val usesSourceColors = source?.let { colors -> options.colors.all { !it.editable || edited.colors[it.key] == colors[it.key] } && edited.blurs.values.all { it == 0 } } == true
    val hasChanges = saved == null || edited.toJson() != saved
    fun leave() {
        // Only this page may close, and not one that was opened meanwhile, also not for the same theme.
        if (session.isOpen && scope.place.path.subpages.lastOrNull() == OpenSubpage("custom-theme", id)) scope.place.back()
    }

    BoxWithConstraints(Modifier.fillMaxSize().imePadding()) {
        val isWide = maxWidth >= 560.dp
        val margin = if (isWide) 24.dp else 16.dp
        Column {
            LazyVerticalGrid(
                GridCells.Adaptive(220.dp), Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(margin, if (isWide) 12.dp else 16.dp, margin, 12.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                item("sources", { GridItemSpan(maxLineSpan) }) {
                    Column(Modifier.padding(bottom = 4.dp), Arrangement.spacedBy(12.dp)) {
                        EditorHeader(edited)
                        EditorSources(edited, options, isWide) { keys ->
                            scope.actions.run {
                                if (keys == null) copyBase(edited, options) else sourceColors(edited, options).let { source -> keys.forEach { edited.colors[it] = source.getValue(it) } }
                            }
                        }
                    }
                }
                items(options.colors.filter { it.editable }, { it.key }, contentType = { "color" }) { color ->
                    FtColorField(
                        color.label, parseHexColor(edited.colors[color.key].orEmpty()) ?: Color.Black, { edited.colors[color.key] = it.toHex() }, allowsAlpha = true,
                        others = options.colors.filter { it.editable && it.key != color.key }.mapNotNull { other -> parseHexColor(edited.colors[other.key].orEmpty())?.let { NamedColor(other.label, it) } },
                        blur = if (color.blurs) edited.blurs[color.key] ?: 0 else null, onBlurChange = { edited.blurs[color.key] = it },
                    )
                }
            }
            // An import makes it another theme, which is not saved yet.
            val isSaved = saved?.get("id")?.text == edited.id
            FtButtonGroup(Modifier.fillMaxWidth().padding(horizontal = margin + 5.dp).padding(bottom = if (isWide) 7.dp else 11.dp).navigationBarsPadding(), Alignment.End, gap = 22.dp, rowGap = 12.dp, parts = isSaved) {
                val keys = "Settings.Theme Settings.Custom Theme"
                if (isSaved) {
                    FtButton(t("$keys.Delete Theme"), {
                        scope.overlays.prompt(
                            title = t("$keys.Delete Theme"), message = t("$keys.Delete Theme Confirmation", "name" to edited.name),
                            buttons = listOf(
                                PromptButton(t("$keys.Delete Theme"), "trash", destructive = true) {
                                    scope.actions.run { if (Core.call<IdInput, Boolean>("settings.deleteCustomTheme", IdInput(edited.id))) leave() }
                                },
                                PromptButton(t("Cancel"), "xmark"),
                            ),
                        )
                    }, icon = "trash", tone = Tone.Destructive)
                }
                FtButton(t("$keys.Reset Colors"), { scope.actions.run { copyBase(edited, options) } }, icon = "arrow-rotate-left", enabled = !usesSourceColors)
                saved?.let { last -> FtButton(t("$keys.Discard Changes"), { edited.load(last) }, icon = "arrow-rotate-left", enabled = hasChanges) }
                FtButton(t("$keys.Save and Apply"), {
                    scope.actions.run { if (Core.call<SaveThemeInput, Boolean>("settings.saveCustomTheme", SaveThemeInput(edited.toJson(), systemDark))) leave() }
                }, icon = "floppy-disk", tone = Tone.Primary, enabled = hasChanges)
            }
        }
    }
}

@Composable
private fun EditorHeader(edited: EditedTheme) {
    val scope = LocalSettingsScope.current
    val context = LocalContext.current
    val keys = "Settings.Theme Settings.Custom Theme"
    fun take(input: ImportInput) = scope.actions.run { Core.call<ImportInput, JsonObject?>("settings.importCustomTheme", input)?.let(edited::load) }
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
        FtTextField(
            edited.name, { edited.name = it }, t("$keys.Theme Name"), Modifier.weight(1f).outlineBounds(), icon = "font", maxLength = 80,
            placeholder = t("Form Inputs.Example", "example" to t("Settings.Theme Settings.Base Theme.Dark")),
        )
        // The touch area of the last button reaches 4 dp into the margin.
        Row(Modifier.offset(x = 4.dp), Arrangement.spacedBy(4.dp)) {
            FtIconButton("import", t("$keys.Import Theme"), { scope.actions.run { scope.files.open("application/json", "text/plain", "application/octet-stream")?.let { take(ImportInput(uri = it.uri)) } } }, variant = IconButtonVariant.Base)
            FtIconButton("paste", t("$keys.Import from Clipboard"), {
                val clip = context.getSystemService(ClipboardManager::class.java).primaryClip
                take(ImportInput(text = clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString().orEmpty()))
            }, variant = IconButtonVariant.Base)
            FtIconButton("export", t("$keys.Export Theme"), {
                scope.actions.run { scope.files.save(Core.call<DraftOnly, FileOffer>("settings.exportCustomTheme", DraftOnly(edited.toJson()))) }
            }, variant = IconButtonVariant.Base)
            FtIconButton("share-nodes", t("$keys.Share Theme"), {
                scope.actions.run { scope.host.openLink(Core.call<DraftOnly, String>("settings.shareCustomTheme", DraftOnly(edited.toJson()))) }
            }, variant = IconButtonVariant.Base)
        }
    }
}

/** What the theme starts from. A change copies the colors that depend on it: all, or those with the given keys. */
@Composable
private fun EditorSources(edited: EditedTheme, options: ThemeEditorOptions, isWide: Boolean, onCopy: (keys: List<String>?) -> Unit) {
    val palette = rememberChoices("mainColor").value?.options.orEmpty().map { SelectOption(it.value.text, it.label, color = it.swatch?.let(::parseHexColor)) }
    val fields = @Composable { modifier: Modifier ->
        FtSelect(
            t("Settings.Theme Settings.Custom Theme.Based On"), options.baseThemes.map { SelectOption(it.value, it.label) }, edited.basedOn,
            { edited.basedOn = it; onCopy(null) }, modifier, "palette",
        )
        FtSelect(
            t("Settings.Theme Settings.Main Color Theme.Main Color Theme"), palette, edited.mainColor,
            { edited.mainColor = it; onCopy(options.mainColorKeys) }, modifier, "palette", iconColor = Otx.colors.primary,
        )
        FtSelect(
            t("Settings.Theme Settings.Secondary Color Theme"), palette, edited.secondaryColor,
            { edited.secondaryColor = it; onCopy(options.secondaryColorKeys) }, modifier, "palette", iconColor = Otx.colors.accent,
        )
        Box(Modifier.height(56.dp), Alignment.Center) { FtSwitch(t("Settings.Theme Settings.Dark Theme"), edited.isDark, { edited.isDark = it }) }
    }
    if (isWide) Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { fields(Modifier.weight(1f, fill = false).widthIn(max = 260.dp).outlineBounds()) }
    else Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { fields(Modifier.outlineBounds()) }
}
