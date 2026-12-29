package org.opentubex.app.browse

import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.SelectionContainer
import org.opentubex.app.design.focusRing
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.userText
import org.opentubex.app.items.ChannelTarget
import org.opentubex.app.items.Effects
import org.opentubex.app.items.ItemGridScope
import org.opentubex.app.items.LinkTarget
import org.opentubex.app.items.act
import org.opentubex.app.items.cards.ChannelBubble
import org.opentubex.app.items.cards.ItemImage
import org.opentubex.app.items.cards.RichTextView
import org.opentubex.app.items.cards.TranslateButton
import org.opentubex.app.items.cards.clickableLink
import org.opentubex.app.items.rememberItemActions
import org.opentubex.app.model.ChannelAbout
import org.opentubex.app.model.ChannelLink
import org.opentubex.app.model.ChannelTag
import org.opentubex.app.model.Effect
import org.opentubex.app.model.LabeledValue
import org.opentubex.app.model.PageInput
import org.opentubex.app.shell.LocalNavigator
import org.opentubex.app.shell.PagePreview
import org.opentubex.app.shell.Route

/** What a channel says about itself. */
@OptIn(ExperimentalLayoutApi::class)
internal fun ItemGridScope.about(about: ChannelAbout, page: String) {
    if (about.description.text.isNotEmpty()) item("about-description", "about") {
        val navigator = LocalNavigator.current
        Section(t("Channel.About.Channel Description")) {
            SelectionContainer { RichTextView(about.description, Otx.type.body.copy(fontSize = 17.sp, lineHeight = 22.sp), navigator::openLink) }
            about.translation?.let { TranslateButton(it, Modifier.padding(top = 8.dp)) { act("channel.translate", PageInput(page)) } }
        }
    }
    if (about.links.isNotEmpty()) item("about-links", "about") { Section(t("Channel.About.Links")) { for (link in about.links) LinkRow(link) } }
    if (about.details.isNotEmpty()) item("about-details", "about") { Section(t("Channel.About.Details")) { Details(about.details) } }
    if (about.channels.isNotEmpty()) item("about-channels", "about") {
        val navigator = LocalNavigator.current
        val actions = rememberItemActions()
        Section(t("Channel.About.Featured Channels")) {
            FlowRow {
                for (channel in about.channels) ChannelBubble(
                    channel.name, channel.avatar, { channel.route?.let { navigator.open(Route(it), PagePreview(channel.name, avatar = channel.avatar)) } },
                    onMenu = { actions.openChannelMenu(ChannelTarget(channel.id, channel.name, channel.avatar)) },
                )
            }
        }
    }
    if (about.tags.isNotEmpty()) item("about-tags", "about") {
        Section(t("Channel.About.Tags.Tags"), gap = 10.dp) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(15.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) { for (tag in about.tags) TagChip(tag) }
        }
    }
}

/** @param gap below it, to the next section or the end of the card */
@Composable
private fun Section(title: String, gap: Dp = 20.dp, content: @Composable () -> Unit) = Column(Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, bottom = gap)) {
    Text(title, Modifier.padding(bottom = 19.dp).semantics { heading() }, style = Otx.type.pageTitle)
    content()
}

@Composable
private fun LinkRow(link: ChannelLink) {
    val interactions = remember { MutableInteractionSource() }
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 54.dp)
            .focusRing(interactions, outset = 4.dp)
            .clickableLink(LinkTarget(link.url, link.title), interactions) { Effects.run(Effect.Link(link.url)) }
            .padding(vertical = 5.dp),
        Arrangement.spacedBy(12.dp),
        Alignment.CenterVertically,
    ) {
        if (link.icon == null) FtIcon("link", null, Modifier.size(24.dp)) else ItemImage(link.icon, Modifier.size(24.dp), ContentScale.Fit, fallbackIcon = "link", fallbackSize = 24.dp, isContent = false)
        Column(Modifier.weight(1f)) {
            Text(link.title, style = Otx.type.plain.userText())
            Text(link.url, color = Otx.colors.link, style = Otx.type.plainSmall)
        }
    }
}

@Composable
private fun Details(details: List<LabeledValue>) {
    val style = Otx.type.plain.copy(fontWeight = FontWeight.Bold)
    val width = measureLabels(details.map(LabeledValue::label), style).maxOrNull() ?: 0.dp
    Column(Modifier.padding(3.dp), Arrangement.spacedBy(3.6.dp)) {
        for (detail in details) Row(Modifier.semantics(mergeDescendants = true) {}, Arrangement.spacedBy(12.dp)) {
            Text(detail.label, Modifier.width(width), style = style)
            Text(detail.value, style = Otx.type.plain.userText())
        }
    }
}

/** Searches YouTube for one of the channel's tags. */
@Composable
private fun TagChip(tag: ChannelTag) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val rest = colors.primary.copy(alpha = 0.16f).compositeOver(colors.card)
    val held = colors.primary.copy(alpha = 0.26f).compositeOver(colors.card)
    val style = PressStyle(rest, if (tag.route == null) rest else held, if (tag.route == null) rest else held, 8.dp * roundness, 4.dp * roundness, focus = colors.primary, focusContrast = colors.focusContrast)
    val label = t("Channel.About.Tags.Search for", "tag" to tag.label)
    Box(
        Modifier
            .pressSurface(interactions, style)
            .then(if (tag.route == null) Modifier else Modifier.clickableLink(LinkTarget(tag.route, tag.label), interactions).semantics { contentDescription = label })
            .padding(7.dp),
        Alignment.Center,
    ) { Text(tag.label, style = Otx.type.plain.userText()) }
}
