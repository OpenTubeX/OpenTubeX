package org.opentubex.app.player.captions

import android.graphics.Typeface
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAbsoluteAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.design.Otx
import org.opentubex.app.design.ShownEffect

private const val REFRESH_MS = 40L
/** A paused video only moves when the viewer seeks. */
private const val PAUSED_REFRESH_MS = 250L
/** How far captions stay away from the edges of the picture, as a share of it. */
private const val MARGIN = 0.05f

/** What shows at one moment. Words that have not been spoken yet are counted out. */
private class Shown(val cues: List<Cue>, val time: Double) {
    private fun spoken() = cues.sumOf { cue -> cue.steps.count { it <= time } }
    fun looksLike(other: Shown) = cues.size == other.cues.size && cues.indices.all { cues[it] === other.cues[it] } && spoken() == other.spoken()
}

/**
 * The captions over the picture.
 *
 * @param picture where the video is, in pixels of this box
 * @param position in seconds on the timeline of the captions
 * @param stream captions that the player reads from the stream itself
 * @param lift how much of the bottom the controls cover
 */
@Composable
internal fun CaptionView(captions: CaptionController, picture: Rect, position: () -> Double, isPlaying: Boolean, stream: List<Cue>, lift: Dp, modifier: Modifier = Modifier) {
    if (captions.selected == null || picture.isEmpty) return
    val saved by rememberSetting("defaultCaptionSettings", "{}")
    val style = remember(saved) { CaptionStyle.parse(saved) }
    val main = remember { mutableStateOf(Shown(emptyList(), 0.0)) }
    val second = remember { mutableStateOf(Shown(emptyList(), 0.0)) }
    ShownEffect(captions.cues, captions.secondaryCues, isPlaying) {
        do {
            val time = position() - captions.offsetSeconds
            for ((state, cues) in listOf(main to captions.cues, second to captions.secondaryCues)) {
                val next = Shown(cues.at(time), time)
                if (!next.looksLike(state.value)) state.value = next
            }
            delay(if (isPlaying) REFRESH_MS else PAUSED_REFRESH_MS)
        } while (!captions.cues.isEmpty || !captions.secondaryCues.isEmpty)
    }
    val lifted by animateFloatAsState(if (lift > 0.dp) 1f else 0f, Otx.motion.defaultEffects(), label = "captions")
    Captions(main.value.cues + stream, main.value.time, second.value.cues, style, picture, { lift * lifted }, modifier)
}

/** Draws cues in a picture. The settings show their preview with it too. */
@Composable
internal fun Captions(cues: List<Cue>, time: Double, secondary: List<Cue>, style: CaptionStyle, picture: Rect, lift: () -> Dp, modifier: Modifier = Modifier) {
    val density = LocalDensity.current
    val width = with(density) { picture.width.toDp() }
    val height = with(density) { picture.height.toDp() }
    val fontSize = with(density) { style.fontSize(height.value).dp.toSp() }
    Box(modifier.fillMaxSize().clearAndSetSemantics {}) {
        Box(Modifier.offset { IntOffset(picture.left.toInt(), picture.top.toInt()) }.wrapContentSize(AbsoluteAlignment.TopLeft, unbounded = true).size(width, height)) {
            val placed = cues.map { cue -> if (style.positionArea == CaptionStyle.DEFAULT) cue else cue.movedTo(style.positionArea) }
            // Cues for the same place stack in the order they started.
            for ((place, group) in placed.groupBy { Triple(it.region, it.vertical, it.align) }) CueBlock(place.first, place.second, place.third, group, time, style, fontSize, width, height, lift)
            if (secondary.isNotEmpty()) {
                // Between two of the main cues, it stays where it is beside them.
                val beside = placed.ifEmpty { listOf(Cue(0.0, 0.0, emptyList()).let { if (style.positionArea == CaptionStyle.DEFAULT) it else it.movedTo(style.positionArea) }) }
                val atTop = beside.none { it.vertical == Cue.Vertical.Top && it.region.top < 40 }
                val align = beside.first().align
                val plain = secondary.map { cue -> Cue(cue.start, cue.end, listOf(Span(cue.spans.joinToString("", transform = Span::text)))) }
                CueBlock(Cue.Region(), if (atTop) Cue.Vertical.Top else Cue.Vertical.Bottom, align, plain, time, style, fontSize, width, height, lift)
            }
        }
    }
}

/** Where the settings put every cue, instead of its own place. */
private fun Cue.movedTo(area: String): Cue {
    val vertical = if (area.startsWith("TOP")) Cue.Vertical.Top else if (area.startsWith("CENTER")) Cue.Vertical.Center else Cue.Vertical.Bottom
    val align = if (area.endsWith("LEFT")) Cue.Align.Left else if (area.endsWith("RIGHT")) Cue.Align.Right else Cue.Align.Center
    return copy(region = Cue.Region(), vertical = vertical, align = align)
}

@Composable
private fun CueBlock(
    region: Cue.Region, vertical: Cue.Vertical, align: Cue.Align, cues: List<Cue>, time: Double, style: CaptionStyle, fontSize: TextUnit, width: Dp, height: Dp, lift: () -> Dp,
) {
    // The usual places keep a margin. Captions with a place of their own bring it along.
    val top = maxOf(region.top / 100, if (region.top <= 0f) MARGIN else 0f)
    val bottom = minOf((region.top + region.height) / 100, 1 - MARGIN)
    val left = maxOf(region.left / 100, if (region.left <= 0f) MARGIN else 0f)
    val right = minOf((region.left + region.width) / 100, 1 - MARGIN)
    if (bottom <= top || right <= left) return
    val horizontalBias = when (align) { Cue.Align.Left -> -1f; Cue.Align.Center -> 0f; Cue.Align.Right -> 1f }
    val verticalBias = when (vertical) { Cue.Vertical.Top -> -1f; Cue.Vertical.Center -> 0f; Cue.Vertical.Bottom -> 1f }
    Box(
        Modifier
            .offset { IntOffset((width * left).roundToPx(), (height * top).roundToPx()) }
            .width(width * (right - left))
            .height(height * (bottom - top)),
        contentAlignment = BiasAbsoluteAlignment(horizontalBias, verticalBias),
    ) {
        Column(
            Modifier.offset {
                // Only captions in the way of the controls make room for them.
                val covered = lift().toPx() - (height * (1 - bottom)).toPx()
                IntOffset(0, if (vertical == Cue.Vertical.Bottom && bottom > 0.7f) -covered.coerceAtLeast(0f).toInt() else 0)
            },
            horizontalAlignment = when (align) {
                Cue.Align.Left -> AbsoluteAlignment.Left
                Cue.Align.Center -> Alignment.CenterHorizontally
                Cue.Align.Right -> AbsoluteAlignment.Right
            },
        ) {
            for (cue in cues) CueText(cue, time, style, fontSize, align)
        }
    }
}

@Composable
private fun CueText(cue: Cue, time: Double, style: CaptionStyle, fontSize: TextUnit, align: Cue.Align) {
    if (cue.isVertical) {
        val first = cue.spans.firstOrNull() ?: return
        // Each line of vertical writing is a column of upright characters.
        val lines = remember(cue) { cue.spans.joinToString("", transform = Span::text).lines().map { line -> line.toList().joinToString("\n") } }
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            for (line in if (cue.writing == "vertical-rl") lines.reversed() else lines) CueLines(cue.copy(spans = listOf(first.copy(text = line, start = null))), time, style, fontSize, TextAlign.Center)
        }
        return
    }
    CueLines(cue, time, style, fontSize, when (align) { Cue.Align.Left -> TextAlign.Left; Cue.Align.Center -> TextAlign.Center; Cue.Align.Right -> TextAlign.Right })
}

@Composable
private fun CueLines(cue: Cue, time: Double, style: CaptionStyle, fontSize: TextUnit, align: TextAlign) {
    val density = LocalDensity.current
    val appFont = Otx.type.family
    val opacity = style.fontOpacity ?: 1f
    val color = cssColor(style.fontColor, Color.White).copy(alpha = opacity)
    val background = cssColor(style.backgroundColor, Color.Black).copy(alpha = style.shownBackgroundOpacity)
    val overrides = style.fontColor.isNotEmpty()
    val spoken = cue.steps.count { it <= time }
    val text = remember(cue, spoken, style, fontSize) {
        buildAnnotatedString {
            for (span in cue.spans) withStyle(span.toStyle(style, fontSize, color, overrides, isHidden = span.start?.let { it > time } == true)) { append(span.text) }
        }
    }
    val edge = if (style.characterEdgeStyle == CaptionStyle.DEFAULT) cue.spans.firstNotNullOfOrNull(Span::edge)?.type else EDGE_TYPES[style.characterEdgeStyle]
    val size = with(density) { fontSize.toPx() }
    val base = TextStyle(
        color = color, fontSize = fontSize, lineHeight = fontSize * 1.3f, fontFamily = captionFont(style.fontFamily, appFont), textAlign = align,
        textDirection = if (cue.rtl) TextDirection.Rtl else TextDirection.Content, shadow = shadowOf(edge, size, opacity),
    )
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    val paintsBackground = !cue.ownBackground || style.backgroundColor.isNotEmpty() || style.backgroundOpacity != null
    val padding = with(density) { (size * 0.22f).toDp() }
    Box(
        Modifier
            .drawBehind {
                if (!paintsBackground || background.alpha == 0f) return@drawBehind
                val shown = layout ?: return@drawBehind
                val inset = padding.toPx()
                for (line in 0 until shown.lineCount) {
                    val lineLeft = shown.getLineLeft(line)
                    val lineRight = shown.getLineRight(line)
                    if (lineRight - lineLeft < 1f) continue
                    val lineTop = shown.getLineTop(line)
                    drawRoundRect(background, Offset(lineLeft, lineTop), Size(lineRight - lineLeft + 2 * inset, shown.getLineBottom(line) - lineTop), CornerRadius(4.dp.toPx()))
                }
            }
            .padding(horizontal = padding),
    ) {
        if (edge == "outline") BasicText(
            text.withoutColors(), style = base.copy(color = Color(0xFF222222).copy(alpha = opacity), shadow = null, drawStyle = Stroke(size * 0.14f, cap = StrokeCap.Round, join = StrokeJoin.Round)),
        )
        BasicText(text, style = base, onTextLayout = { layout = it })
    }
}

private val EDGE_TYPES = mapOf("DROP_SHADOW" to "dropShadow", "RAISED" to "raised", "DEPRESSED" to "depressed", "OUTLINE" to "outline", "NONE" to null)

private fun shadowOf(edge: String?, size: Float, opacity: Float): Shadow? {
    val dark = Color(0xFF222222).copy(alpha = opacity)
    return when (edge) {
        "dropShadow" -> Shadow(dark, Offset(size / 16, size / 16), size / 8)
        "raised" -> Shadow(dark, Offset(size / 14, size / 14), 0.1f)
        "depressed" -> Shadow(dark, Offset(-size / 24, -size / 24), 0.1f)
        else -> null
    }
}

private fun Span.toStyle(settings: CaptionStyle, fontSize: TextUnit, color: Color, overridesColor: Boolean, isHidden: Boolean): SpanStyle {
    val own = if (overridesColor) color else this.color?.let(::argb)?.let { it.copy(alpha = it.alpha * color.alpha) } ?: color
    return SpanStyle(
        color = if (isHidden) Color.Transparent else own,
        fontWeight = if (bold) FontWeight.Bold else null,
        fontStyle = if (italic) FontStyle.Italic else null,
        textDecoration = if (underline && !isHidden) TextDecoration.Underline else null,
        background = background?.takeIf { !isHidden && settings.backgroundColor.isEmpty() && settings.backgroundOpacity == null }?.let(::argb) ?: Color.Unspecified,
        fontSize = size?.let { fontSize * it } ?: TextUnit.Unspecified,
        fontFamily = if (settings.fontFamily == CaptionStyle.DEFAULT) family?.let(::cssFont) else null,
        // Without a color, as a shadow of no size still shows below transparent text
        shadow = if (isHidden) Shadow(Color.Transparent) else null,
    )
}

private fun AnnotatedString.withoutColors() = AnnotatedString(text, spanStyles.map { it.copy(item = it.item.copy(color = if (it.item.color == Color.Transparent) Color.Transparent else Color.Unspecified, background = Color.Unspecified)) })

private fun argb(value: String): Color? = runCatching { Color(value.removePrefix("#").toLong(16).toInt()) }.getOrNull()

/** `#rgb` or `#rrggbb`. */
internal fun cssColor(value: String, otherwise: Color): Color {
    val digits = value.removePrefix("#")
    val full = if (digits.length == 3) digits.map { "$it$it" }.joinToString("") else digits
    return if (full.length == 6) full.toLongOrNull(16)?.let { Color(0xFF000000 or it) } ?: otherwise else otherwise
}

private val SERIF_MONOSPACE by lazy { FontFamily(Typeface.create("serif-monospace", Typeface.NORMAL)) }

internal fun captionFont(name: String, appFont: FontFamily): FontFamily = when (name) {
    "MONOSPACED_SERIF" -> SERIF_MONOSPACE
    "PROPORTIONAL_SERIF" -> FontFamily.Serif
    "MONOSPACED_SANS_SERIF" -> FontFamily.Monospace
    "PROPORTIONAL_SANS_SERIF" -> FontFamily.SansSerif
    else -> appFont
}

/** The closest font of the device to a list that YouTube names. */
private fun cssFont(list: String): FontFamily? = when {
    "Courier" in list -> SERIF_MONOSPACE
    "monospace" in list -> FontFamily.Monospace
    "cursive" in list || "Comic" in list -> FontFamily.Cursive
    "sans-serif" in list -> null
    "serif" in list -> FontFamily.Serif
    else -> null
}
