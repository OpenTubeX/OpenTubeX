package org.opentubex.app.watch

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlin.math.ceil
import kotlinx.coroutines.delay
import org.opentubex.app.core.formatNumber
import org.opentubex.app.core.t
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.SelectionContainer
import org.opentubex.app.design.ShimmerHost
import org.opentubex.app.design.cardBackground
import org.opentubex.app.design.linkDecoration
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.shimmer
import org.opentubex.app.design.userText
import org.opentubex.app.items.LinkTarget
import org.opentubex.app.items.cards.WrapRow
import org.opentubex.app.items.cards.clickableLink

private const val PREVIEW_MS = 5000L

/** The cards below the video of a phone, most of which open a sheet. */
@Composable
internal fun PhoneCard(onClick: (() -> Unit)?, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val colors = Otx.colors
    val radius = 16.dp * Otx.shapes.roundness
    val interactions = remember { MutableInteractionSource() }
    val style = PressStyle(Color.Transparent, colors.pressed, colors.pressed, radius, 12.dp * Otx.shapes.roundness, focus = colors.primary, focusContrast = colors.focusContrast)
    Column(
        modifier
            .fillMaxWidth()
            .then(if (LocalPageCards.current == PageCards.Flat) Modifier else Modifier.clip(RoundedCornerShape(radius)).background(colors.card))
            .then(if (onClick == null) Modifier else Modifier.pressSurface(interactions, style).clickable(interactions, indication = null, role = Role.Button, onClick = onClick))
            .heightIn(min = 48.dp)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        Arrangement.spacedBy(8.dp, Alignment.CenterVertically),
        content = content,
    )
}

@Composable
private fun CardHeading(icon: String, title: String, turned: Boolean = false, preview: String? = null) = Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
    FtIcon(icon, null, Modifier.size(20.dp))
    Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
        Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.plain)
        if (preview != null) Text(preview, color = Otx.colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.plainSmall.userText())
    }
    Chevron(turned)
}

@Composable
private fun Chevron(turned: Boolean = false) {
    val turn by animateFloatAsState(if (turned) 180f else 0f, Otx.motion.defaultSpatial(), label = "chevron")
    FtIcon("angle-down", null, Modifier.size(20.dp).graphicsLayer { rotationZ = turn })
}

private class DescriptionChip(val icon: String, val label: String, val count: Int = 0)

/** The start of the description, and what else is in it. */
@Composable
internal fun PhoneDescriptionCard(video: Video, onOpen: () -> Unit, modifier: Modifier = Modifier) = PhoneCard(onOpen, modifier) {
    val stats = video.compactStats
    Row(Modifier.fillMaxWidth().heightIn(min = 24.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        if (stats?.pending == true) {
            Box(Modifier.weight(1f)) { ShimmerHost { Box(Modifier.size(160.dp, 14.dp).shimmer(Otx.shapes.extraSmall)) } }
        } else if (stats != null && !stats.isEmpty) {
            WrapRow(10.dp, Modifier.weight(1f), rowGap = 4.dp) {
                stats.views?.let { CompactStat("eye", it) }
                val time = stats.premiereStarted ?: if (stats.showsDate) stats.date else stats.timeAgo ?: stats.date
                time?.let { CompactStat(if (stats.premiereStarted != null) "tower-broadcast" else if (stats.showsDate) "calendar-days" else "clock", it) }
            }
        } else {
            FtIcon("file-lines", null, Modifier.size(20.dp))
            Text(t("Description.Title"), Modifier.weight(1f), style = Otx.type.body)
        }
        Chevron()
    }
    val preview = video.description?.preview.orEmpty().trim()
    if (preview.isNotEmpty()) {
        Text(preview, color = Otx.colors.textSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis, style = Otx.type.supporting.copy(lineHeight = 19.6.sp).userText())
    }
    val chips = buildList {
        for (label in video.disclosures.map(Disclosure::label).filter(String::isNotEmpty).distinct()) add(DescriptionChip("circle-info", label))
        if (video.music.isNotEmpty()) add(DescriptionChip("music", t("Description.Music"), video.music.size))
        if (video.games.isNotEmpty()) add(DescriptionChip("gamepad", t("Description.Games"), video.games.size))
        // A podcast or course lists only the one that the video is part of.
        for (section in video.sections) add(if (section.items.any { it.route != null }) DescriptionChip("podcast", section.title) else DescriptionChip("users", section.title, section.items.size))
        if (video.tags.isNotEmpty()) add(DescriptionChip("hashtag", t("Description.Video Tags"), video.tags.size))
    }
    if (chips.isNotEmpty()) WrapRow(6.dp, Modifier.padding(top = 2.dp), rowGap = 6.dp) { for (chip in chips) Chip(chip) }
}

@Composable
private fun CompactStat(icon: String, text: String) = Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
    FtIcon(icon, null, Modifier.size(20.dp), Otx.colors.textSecondary)
    Text(text, maxLines = 1, style = Otx.type.plain.copy(fontWeight = FontWeight.SemiBold))
}

@Composable
private fun Chip(chip: DescriptionChip) = Row(
    Modifier.clip(Otx.shapes.small).background(Otx.colors.cardInset).padding(horizontal = 8.dp, vertical = 4.dp),
    Arrangement.spacedBy(6.dp),
    Alignment.CenterVertically,
) {
    val style = Otx.type.supporting.copy(fontSize = 13.sp, lineHeight = 17.sp)
    FtIcon(chip.icon, null, Modifier.size(16.dp))
    Text(chip.label, Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis, style = style.userText())
    if (chip.count > 0) {
        Text(
            formatNumber(chip.count),
            Modifier.clip(Otx.shapes.full).background(Otx.colors.text.copy(alpha = 0.14f)).padding(horizontal = 6.dp, vertical = 1.dp),
            style = style.copy(fontSize = 11.sp, lineHeight = 14.3.sp, fontWeight = FontWeight.SemiBold),
        )
    }
}

@Composable
internal fun PhoneQueueCard(nextTitle: String, onOpen: () -> Unit, modifier: Modifier = Modifier) = PhoneCard(onOpen, modifier) { CardHeading("queue", t("Video.Queue"), preview = nextTitle) }

@Composable
internal fun PhonePlaylistCard(onOpen: () -> Unit, modifier: Modifier = Modifier) = PhoneCard(onOpen, modifier) { CardHeading("list", t("Playlist.Playlist")) }

/** Shows a few comments in turn while the video is paused. The card keeps one height, so that the page never moves. */
@Composable
internal fun PhoneCommentsCard(comments: List<CommentPreview>, isPending: Boolean, isPlaying: Boolean, onOpen: () -> Unit, modifier: Modifier = Modifier) = PhoneCard(onOpen, modifier) {
    Row(Modifier.fillMaxWidth().heightIn(min = 24.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        FtIcon("comment", null, Modifier.size(19.2.dp))
        Text(t("Comments.Comments"), Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.body)
        Chevron()
    }
    if (comments.isEmpty() && !isPending) return@PhoneCard
    var index by remember(comments.map(CommentPreview::id)) { mutableIntStateOf(0) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    if (comments.size > 1 && !isPlaying && !Otx.reducedMotion) LaunchedEffect(comments, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                delay(PREVIEW_MS)
                index = (index + 1) % comments.size
            }
        }
    }
    val density = LocalDensity.current
    // Two lines of text, which grow with the font size of the system. Lines are whole pixels high, and the second one must fit.
    val height = with(density) { (ceil(PREVIEW_LINE.toPx()) * 2).toDp() }.coerceAtLeast(32.dp)
    val shift = with(density) { 4.dp.roundToPx() }
    Box(Modifier.fillMaxWidth().padding(top = 2.dp).height(height), Alignment.CenterStart) {
        if (comments.isEmpty()) ShimmerHost { PreviewSkeleton() }
        else AnimatedContent(
            index.coerceAtMost(comments.lastIndex),
            transitionSpec = {
                (fadeIn(Otx.motion.defaultEffects()) + slideInVertically(Otx.motion.defaultEffects()) { shift }) togetherWith
                    (fadeOut(Otx.motion.defaultEffects()) + slideOutVertically(Otx.motion.defaultEffects()) { -shift })
            },
            label = "comment",
        ) { shown -> Box(Modifier.fillMaxWidth().height(height), Alignment.CenterStart) { PreviewedComment(comments[shown.coerceAtMost(comments.lastIndex)]) } }
    }
    // A single comment and the placeholder keep the room of the dots.
    Row(Modifier.align(Alignment.CenterHorizontally).padding(top = 2.dp).height(9.dp), Arrangement.spacedBy(5.dp), Alignment.CenterVertically) {
        if (comments.size > 1) repeat(comments.size) { dot ->
            val isShown = dot == index
            val alpha by animateFloatAsState(if (isShown) 1f else 0.3f, Otx.motion.defaultEffects(), label = "dot")
            val scale by animateFloatAsState(if (isShown) 1.3f else 1f, Otx.motion.defaultSpatial(), label = "dot")
            Box(Modifier.size(5.dp).graphicsLayer { scaleX = scale; scaleY = scale; this.alpha = alpha }.background(Otx.colors.text, CircleShape))
        }
    }
}

private val PREVIEW_LINE = 19.6.sp

@Composable
private fun PreviewSkeleton() = Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
    // Placeholders have the color of the card otherwise.
    val base = Otx.colors.cardInset
    Box(Modifier.size(32.dp).shimmer(CircleShape, base))
    Column(Modifier.weight(1f), Arrangement.spacedBy(6.dp)) {
        Box(Modifier.fillMaxWidth().height(12.25.dp).shimmer(Otx.shapes.extraSmall, base))
        Box(Modifier.fillMaxWidth(0.6f).height(12.25.dp).shimmer(Otx.shapes.extraSmall, base))
    }
}

@Composable
private fun PreviewedComment(comment: CommentPreview) = Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
    val style = Otx.type.supporting.copy(lineHeight = PREVIEW_LINE)
    if (comment.authorThumb != null) FtAvatar(comment.authorThumb, 32.dp)
    else Box(Modifier.size(32.dp).background(Otx.colors.cardInset, CircleShape), Alignment.Center) { Text(comment.author.removePrefix("@").take(1), maxLines = 1, style = style.copy(fontWeight = FontWeight.SemiBold)) }
    val authorColor = Otx.colors.text
    val text = remember(comment, authorColor) {
        buildAnnotatedString {
            // The name can have another direction than the comment, so it is isolated.
            withStyle(SpanStyle(authorColor, fontWeight = FontWeight.SemiBold)) { append("\u2068${comment.author}\u2069") }
            withStyle(SpanStyle(letterSpacing = 4.sp)) { append(" ") }
            append(comment.text.replace('\n', ' '))
        }
    }
    Text(text, Modifier.weight(1f), Otx.colors.textSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis, style = style.userText())
}

/** The first letter of a name, where pictures of comments are off. */
@Composable
internal fun Initial(name: String, size: Dp, modifier: Modifier = Modifier, fontSize: TextUnit = (size.value / 3).sp) =
    Box(modifier.size(size).background(INITIAL_FILL, CircleShape), Alignment.Center) {
        Text(name.removePrefix("@").take(1), color = Color.Black, maxLines = 1, style = Otx.type.plain.copy(fontSize = fontSize, lineHeight = fontSize))
    }

private val INITIAL_FILL = Color(235, 160, 172)

/** YouTube's summary of the video, folded until it is tapped unless the settings say otherwise. */
@Composable
internal fun SummaryCard(videoId: String, summary: VideoSummary, modifier: Modifier = Modifier) {
    var isOpen by rememberSaveable(videoId) { mutableStateOf(summary.expanded) }
    PhoneCard(null, modifier) {
        Column(Modifier.fillMaxWidth().clickable(role = Role.Button) { isOpen = !isOpen }, Arrangement.spacedBy(4.dp)) {
            CardHeading("robot", t("Video.AI-generated video summary"), turned = isOpen)
            Text(t("Video.Quality and accuracy may vary"), color = Otx.colors.textSecondary, style = Otx.type.supporting)
        }
        AnimatedVisibility(isOpen, enter = expandVertically(Otx.motion.defaultEffects()) + fadeIn(Otx.motion.defaultEffects()), exit = shrinkVertically(Otx.motion.defaultEffects()) + fadeOut(Otx.motion.fastEffects())) {
            SelectionContainer {
                Column(Modifier.padding(top = 8.dp), Arrangement.spacedBy(12.dp)) {
                    for (paragraph in summary.paragraphs) Text(paragraph, style = Otx.type.body.userText())
                }
            }
        }
    }
}

/** What YouTube says about the topic of the video or its broadcaster. */
@Composable
internal fun InfoPanelsCard(panels: List<InfoPanel>, onLink: (String) -> Unit, modifier: Modifier = Modifier) = Column(
    modifier.fillMaxWidth().then(if (LocalPageCards.current == PageCards.Flat) Modifier else Modifier.clip(Otx.shapes.largeIncreased).cardBackground(Otx.shapes.largeIncreased)),
) {
    panels.forEachIndexed { index, panel ->
        if (index > 0) Box(Modifier.padding(horizontal = 16.dp).fillMaxWidth().heightIn(min = 1.dp).background(Otx.colors.divider))
        Row(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(36.dp).background(Otx.colors.primary.copy(alpha = 0.24f), CircleShape), Alignment.Center) { FtIcon("circle-info", null, Modifier.size(20.dp)) }
            Column(Modifier.weight(1f), Arrangement.spacedBy(6.dp)) {
                val text = Otx.type.body.copy(fontSize = 15.sp, lineHeight = 21.sp).userText()
                if (panel.title.isNotEmpty()) Text(panel.title, style = text.copy(fontWeight = FontWeight.SemiBold))
                for (paragraph in panel.paragraphs) Text(paragraph, color = Otx.colors.textSecondary, style = text)
                panel.disclaimer?.takeIf { panel.source != null }?.let { Text(it, color = Otx.colors.textTertiary, style = Otx.type.caption.userText()) }
                val url = panel.url
                val label = panel.source?.let { t("Video.Info panel source", "source" to it) } ?: panel.disclaimer ?: url.orEmpty()
                if (url != null) Row(
                    Modifier.clip(Otx.shapes.small).clickableLink(LinkTarget(url, label)) { onLink(url) }.heightIn(min = 32.dp).semantics { contentDescription = panel.source ?: url },
                    Arrangement.spacedBy(6.dp),
                    Alignment.CenterVertically,
                ) {
                    Text(label, Modifier.weight(1f, fill = false), Otx.colors.link, textDecoration = linkDecoration(), maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.supporting)
                    FtIcon("arrow-up-right-from-square", null, Modifier.size(16.dp), Otx.colors.link)
                }
            }
        }
    }
}
