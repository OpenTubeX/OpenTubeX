package org.opentubex.app.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.t
import org.opentubex.app.design.*
import org.opentubex.app.design.scrollsWithBar
import org.opentubex.app.items.cards.LinkedText

private const val REPOSITORY = "https://github.com/OpenTubeX/OpenTubeX"

@Serializable
private class AppVersion(val version: String, val commit: String? = null, val commitHash: String? = null)

private class License(val label: String, val url: String)
private class AboutLink(val icon: String, val label: String, val url: String?, val license: License? = null)
private class AboutCard(val icon: String, val title: String, val lines: List<List<AboutLink>>, val note: String? = null)

private fun aboutCards() = listOf(
    AboutCard("cube", t("About.Project"), listOf(
        listOf(
            AboutLink("globe", t("About.Website"), "https://opentubex.org/"), AboutLink("file-arrow-down", t("About.Downloads"), "https://opentubex.org/downloads/"),
            AboutLink("file-lines", t("About.Changelog"), "https://opentubex.org/changelog/"),
        ),
        listOf(AboutLink("fab:github", t("About.GitHub releases"), "$REPOSITORY/releases")),
    )),
    AboutCard("circle-question", t("About.Help"), listOf(
        listOf(AboutLink("book-open", t("About.Documentation"), "https://opentubex.org/docs/"), AboutLink("comment", t("About.Discussions"), "$REPOSITORY/discussions?discussions_q=")),
        // Without an address, as it belongs to the app itself.
        listOf(AboutLink("graduation-cap", t("About.Show tutorial"), null)),
        listOf(AboutLink("circle-exclamation", t("About.Report a problem"), "$REPOSITORY/issues")),
    ), t("About.Please check for duplicates before posting")),
    AboutCard("users", t("About.Community"), listOf(listOf(AboutLink("fluxer", "Fluxer", "https://fluxer.opentubex.org"), AboutLink("matrix", t("About.Matrix"), "https://matrix.opentubex.org")))),
    AboutCard("puzzle-piece", t("About.Contribute"), listOf(
        listOf(AboutLink("fab:github", t("About.Source code"), REPOSITORY, License(t("About.AGPLv3"), "https://www.gnu.org/licenses/agpl-3.0.en.html"))),
        listOf(AboutLink("language", t("About.Translate"), "https://translate.opentubex.org"), AboutLink("heart", t("About.Donate"), "https://opentubex.org/donate/")),
    )),
)

/** The version of the app and the places that belong to it. */
@Composable
internal fun AboutPage() = BoxWithConstraints(Modifier.fillMaxSize()) {
    val height = maxHeight
    val width = (maxWidth - 40.dp) * if (LocalConfiguration.current.screenWidthDp <= 680) 0.9f else 0.85f
    Column(
        Modifier.fillMaxSize().scrollsWithBar().navigationBarsPadding().heightIn(min = height).padding(vertical = 44.dp),
        Arrangement.spacedBy(32.dp, Alignment.CenterVertically), Alignment.CenterHorizontally,
    ) {
        Column(Modifier.width(width), horizontalAlignment = Alignment.CenterHorizontally) {
            // The version brings about 5 dp of its own above and below, as its font is higher than its lines.
            FtLogoFull(Modifier.padding(bottom = 19.dp).widthIn(max = 500.dp).fillMaxWidth())
            val version = rememberCall<NoInput, AppVersion>("settings.version", NoInput).value
            // Not translated, so that users can paste them into bug reports as they are.
            SelectionContainer {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        // The space keeps a line's place until it is known.
                        version?.let { "v${it.version} Beta" } ?: " ",
                        style = Otx.type.body.copy(fontSize = 32.sp, lineHeight = 32.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.01).em), textAlign = TextAlign.Center,
                    )
                    if (version?.commit != null) {
                        val host = LocalSettingsScope.current.host
                        val url = "$REPOSITORY/commit/${version.commitHash}"
                        val link = LinkAnnotation.Clickable(url, linkStyles()) { host.openLink(url) }
                        LinkedText(buildAnnotatedString { append("Commit: "); withLink(link) { append(version.commit) } }, Otx.type.plain)
                    }
                }
            }
        }
        AboutCards(aboutCards(), minOf(width, 860.dp))
    }
}

/** As many columns as have room, whose cards are as high as their neighbors. */
@Composable
private fun AboutCards(cards: List<AboutCard>, width: Dp) {
    val columns = ((width + 16.dp) / (288.dp + 16.dp)).toInt().coerceIn(1, cards.size)
    Column(Modifier.width(width), Arrangement.spacedBy(16.dp)) {
        for (row in cards.chunked(columns)) {
            Row(Modifier.height(IntrinsicSize.Max), Arrangement.spacedBy(16.dp)) {
                for (card in row) AboutCard(card, Modifier.weight(1f).fillMaxHeight())
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun AboutCard(card: AboutCard, modifier: Modifier) {
    val colors = Otx.colors
    Row(modifier.background(colors.cardInset, Otx.shapes.large).padding(18.dp), Arrangement.spacedBy(14.dp)) {
        Box(Modifier.size(40.dp).background(colors.primary.copy(alpha = 0.16f).compositeOver(colors.card), CircleShape), Alignment.Center) {
            FtIcon(card.icon, null, Modifier.size(24.dp), colors.primary)
        }
        Column(Modifier.weight(1f)) {
            Text(card.title, Modifier.padding(bottom = 6.dp).semantics { heading() }, style = Otx.type.rowTitle.copy(fontSize = 18.72.sp, fontWeight = FontWeight.Bold))
            for (line in card.lines) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    for (link in line) AboutLink(link)
                }
            }
            if (card.note != null) Text(card.note, color = colors.textTertiary, style = Otx.type.body.copy(fontSize = 14.4.sp, lineHeight = 21.6.sp))
        }
    }
}

@Composable
private fun AboutLink(link: AboutLink) {
    val host = LocalSettingsScope.current.host
    // The height of a card counts the lines of links by their narrowest width, which would otherwise be that of a broken label.
    Row(Modifier.width(IntrinsicSize.Max), Arrangement.spacedBy(5.dp), Alignment.CenterVertically) {
        Row(
            Modifier.clip(Otx.shapes.extraSmall).then(if (link.url == null) Modifier.clickable(role = Role.Button) { host.showTutorial() } else Modifier.settingsLink(link.url, link.label)),
            Arrangement.spacedBy(5.dp), Alignment.CenterVertically,
        ) {
            FtIcon(link.icon, null, Modifier.size(18.24.dp), Otx.colors.link)
            Text(link.label, color = Otx.colors.link, textDecoration = linkDecoration(), style = Otx.type.body)
        }
        if (link.license != null) {
            val style = SpanStyle(Otx.colors.link, textDecoration = linkDecoration())
            Text(
                buildAnnotatedString { append("("); withStyle(style) { append(link.license.label) }; append(")") },
                Modifier.clip(Otx.shapes.extraSmall).settingsLink(link.license.url, link.license.label), style = Otx.type.body,
            )
        }
    }
}
