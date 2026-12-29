package org.opentubex.app.design

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.unit.dp
import org.opentubex.app.R

internal val gallerySections: List<Pair<String, @Composable () -> Unit>> = listOf(
    "Buttons" to { Buttons() },
    "Button sizes and groups" to { ButtonSizes() },
    "Icon buttons" to { IconButtons() },
    "Text fields" to { TextFields() },
    "Selects" to { Selects() },
    "Switches, checkboxes, radio buttons" to { Toggles() },
    "Sliders" to { Sliders() },
    "Chips and tabs" to { ChipsAndTabs() },
    "Progress and placeholders" to { Progress() },
    "Badges and avatars" to { Badges() },
    "Cards, rows and messages" to { Cards() },
    "Colors" to { Colors() },
    "Text styles" to { TextStyles() },
    "Fonts" to { Fonts() },
    "Icons, Material" to { AllIcons(IconPack.Material) },
    "Icons, Remix" to { AllIcons(IconPack.Remix) },
)

@Composable
private fun Flow(content: @Composable () -> Unit) =
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) { content() }

@Composable
private fun Buttons() {
    for (tone in Tone.entries) {
        Flow {
            for (variant in ButtonVariant.entries) FtButton(variant.name, {}, icon = if (tone == Tone.Destructive) "trash" else "arrow-right", variant = variant, tone = tone)
        }
    }
    Flow {
        var selected by remember { mutableStateOf(true) }
        FtButton("Selected", { selected = !selected }, icon = "bell", selected = selected, tone = Tone.Primary)
        FtButton("Square", {}, square = true)
        FtButton("Disabled", {}, enabled = false, icon = "xmark")
        FtButton("Own color", {}, variant = ButtonVariant.Filled, color = ButtonColor(Color(0xFF9146FF), Color.White), icon = "fab:twitch")
        FtButton("Own color", {}, color = ButtonColor(Color(0xFF9146FF), Color.White), icon = "fab:twitch")
    }
}

@Composable
private fun ButtonSizes() {
    for (size in ButtonSize.entries) FtButton(size.name, {}, icon = "play", size = size, variant = ButtonVariant.Filled, tone = Tone.Primary)
    FtButtonGroup {
        FtButton("Press", {}, icon = "check", tone = Tone.Primary)
        FtButton("one of", {})
        FtButton("these", {}, variant = ButtonVariant.Outlined)
    }
}

@Composable
private fun IconButtons() {
    Flow {
        for (variant in IconButtonVariant.entries) FtIconButton(if (variant == IconButtonVariant.Favorite) "heart-filled" else "gear", variant.name, {}, variant = variant, size = 48.dp)
        FtIconButton("ellipsis-vertical", "More", {})
        FtIconButton("arrows-rotate", "Refreshing", {}, variant = IconButtonVariant.Accent, spins = true)
        FtIconButton("bell", "Disabled", {}, enabled = false)
        FtIconButton("filter", "Selected", {}, variant = IconButtonVariant.Primary, selected = true)
    }
}

@Composable
private fun TextFields() {
    var text by remember { mutableStateOf("") }
    var filled by remember { mutableStateOf("Some text") }
    var password by remember { mutableStateOf("secret") }
    var query by remember { mutableStateOf("") }
    FtTextField(text, { text = it }, "Outlined", Modifier.fillMaxWidth(), icon = "circle-user", placeholder = "Placeholder", supportingText = "Supporting text")
    FtTextField(text, { text = it }, "With an error", Modifier.fillMaxWidth(), isError = true, supportingText = "This is not right")
    FtTextField(filled, { filled = it }, "Filled", Modifier.fillMaxWidth(), FieldVariant.Filled)
    FtTextField(password, { password = it }, "Password", Modifier.fillMaxWidth(), password = true)
    FtTextField(text, { text = it }, "Several lines", Modifier.fillMaxWidth(), minLines = 3)
    FtTextField("Cannot change", {}, "Disabled", Modifier.fillMaxWidth(), enabled = false)
    FtSuggestField(
        query, { query = it }, "Search with suggestions", listOf("mountains", "music", "museums").filter { query in it },
        { query = it }, Modifier.fillMaxWidth(), icon = "magnifying-glass",
    )
}

@Composable
private fun Selects() {
    var quality by remember { mutableStateOf("1080p") }
    var pack by remember { mutableStateOf("a") }
    var kinds by remember { mutableStateOf(setOf("Videos", "Live")) }
    FtSelect("Quality", listOf("2160p", "1440p", "1080p", "720p", "480p").map { SelectOption(it, it) }, quality, { quality = it }, Modifier.fillMaxWidth(), icon = "video")
    FtSelect("Without a label", listOf(SelectOption("a", "Material", "shapes"), SelectOption("b", "Red", color = Color.Red)), pack, { pack = it }, Modifier.fillMaxWidth(), showsLabel = false)
    FtMultiSelect("Several", listOf("Videos", "Shorts", "Live", "Posts").map { SelectOption(it, it) }, kinds, { kinds = it }, Modifier.fillMaxWidth(), emptyLabel = "None")
    FtSelect("Disabled", listOf(SelectOption(1, "One")), 1, {}, Modifier.fillMaxWidth(), enabled = false)
}

@Composable
private fun Toggles() {
    var on by remember { mutableStateOf(true) }
    var one by remember { mutableIntStateOf(1) }
    FtSwitch("Switch", on, { on = it }, description = "With a description", after = { FtHelp("What this switch does, in a sentence or two.") })
    FtSwitch("At the end", !on, { on = !it }, Modifier.fillMaxWidth(), trailing = true, icon = "bell")
    FtSwitch("Disabled", true, {}, enabled = false)
    FtCheckbox("Some of them", ToggleableState.Indeterminate, {})
    FtRadioList(listOf(Choice(1, "One"), Choice(2, "Other", help = "Help"), Choice(3, "Disabled", enabled = false)), one, { one = it }, title = "Radio buttons")
}

@Composable
private fun Sliders() {
    var percent by remember { mutableIntStateOf(100) }
    var speed by remember { mutableFloatStateOf(1f) }
    FtSlider("Font size", percent, { percent = it }, 75..150, step = 5, unit = "%", onPreview = { percent = it })
    FtSlider("Speed", speed, { speed = it }, 0f..3f, 0.25f, showsLabel = false, modifier = Modifier.fillMaxWidth())
    FtSlider("Off at the start", 0, {}, 0..10, minLabel = "Off")
    FtSlider("Disabled", 30, {}, 0..100, enabled = false)
}

@Composable
private fun ChipsAndTabs() {
    var kinds by remember { mutableStateOf(setOf("video")) }
    var sort by remember { mutableStateOf("new") }
    var tab by remember { mutableStateOf("videos") }
    var page by remember { mutableStateOf("theme") }
    FtMultiFilterChips(listOf(Chip("video", "Videos", "film"), Chip("short", "Shorts"), Chip("live", "Live", "tower-broadcast")), kinds, { kinds = it }, title = "Kinds")
    FtFilterChips(listOf(Chip("new", "Newest"), Chip("old", "Oldest"), Chip("top", "Most viewed")), sort, { sort = it })
    val tabs = listOf(Tab("videos", "Videos", "video"), Tab("shorts", "Shorts", "film"), Tab("live", "Live", "tower-broadcast"), Tab("posts", "Posts", "message"), Tab("new", "New", "fire"))
    FtTabs(tabs, tab, { tab = it })
    FtTabs(tabs, tab, { tab = it }, stacks = true)
    FtSegmentedTabs(listOf(Tab("theme", "Theme", "palette"), Tab("layout", "Layout", "table-columns"), Tab("lists", "Video lists", "images")), page, { page = it })
    FtSegmentedTabs(listOf(Tab("theme", "Feeds", "rss"), Tab("layout", "Channels", "users")), page, { page = it })
}

@Composable
private fun Progress() {
    var share by remember { mutableFloatStateOf(0.6f) }
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) { for (size in LoaderSize.entries) FtLoader(size) }
    FtLinearProgress({ share })
    FtLinearProgress({ share }, flat = true)
    FtLinearProgress(null)
    FtButton("Change", { share = if (share > 0.9f) 0.1f else share + 0.2f }, icon = "plus")
    ShimmerHost { Box(Modifier.fillMaxWidth().height(80.dp).shimmer()) }
}

@Composable
private fun Badges() {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        FtDotBadge()
    }
    FtChannelName("A verified channel", isVerified = true, subscribedLabel = "Subscribed")
    FtChannelName("A musician", isArtist = true)
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        FtAvatar(null, 50.dp)
        FtLogo(showsName = true)
    }
}

@Composable
private fun Cards() {
    FtCard { Text("A card that the glow of the page shows through", Modifier.padding(top = 13.dp)) }
    FtCard(onClick = {}) { Text("A card that is a button", Modifier.padding(top = 13.dp)) }
    Column {
        FtListRow("A row", onClick = {}, icon = "house")
        FtListRow("The chosen row", onClick = {}, icon = "check", selected = true, supporting = "With a second line")
        FtListRow("Leads to more", onClick = {}, icon = "share-nodes", opensMore = true)
        FtListRow("Deletes something", onClick = {}, icon = "trash", isDestructive = true)
        FtListRow("Disabled", onClick = {}, icon = "download", enabled = false)
    }
    FtStatusMessage("Nothing here yet", icon = "film", description = "Videos show here once there are some.") { FtButton("Do something", {}, icon = "plus") }
    FtStatusMessage("This did not work", isError = true) { FtButton("Try again", {}, icon = "arrows-rotate") }
    FtStatusMessage("The rest did not load", compact = true, isError = true) { FtIconButton("arrows-rotate", "Try again", {}, variant = IconButtonVariant.Base) }
}

@Composable
private fun Colors() {
    var color by remember { mutableStateOf(Color(0xFFF34132)) }
    FtColorField("Accent", color, { color = it }, others = listOf(NamedColor("Blue", Color(0xFF3B82F6))))
    FtColorField("Translucent", color.copy(alpha = 0.6f), {}, allowsAlpha = true)
}

@Composable
private fun TextStyles() = Otx.type.run {
    for ((name, style) in listOf(
        "Page title" to pageTitle, "Section title" to sectionTitle, "Sheet title" to sheetTitle, "Status" to statusTitle, "Panel title" to panelTitle,
        "Row title" to rowTitle, "Body" to body, "Label" to label, "Supporting" to supporting, "Caption" to caption,
    )) Text(name, style = style)
}

@Composable
private fun Fonts() {
    for (font in OtxFonts.bundled) Text("$font 0123 äß Привет", style = Otx.type.body.copy(fontFamily = OtxFonts.family(font)))
}

@Composable
private fun AllIcons(pack: IconPack) {
    val context = LocalContext.current
    val names = remember(pack) {
        context.resources.openRawResource(if (pack == IconPack.Material) R.raw.icons_material else R.raw.icons_remix).bufferedReader()
            .readLines().flatMap { it.substringBefore('\t').split(',') }
    }
    Box(Modifier.height(320.dp)) {
        LazyVerticalGrid(GridCells.Adaptive(40.dp)) { items(names) { FtIcon(it, it, Modifier.padding(8.dp).size(24.dp), pack = pack) } }
    }
}
