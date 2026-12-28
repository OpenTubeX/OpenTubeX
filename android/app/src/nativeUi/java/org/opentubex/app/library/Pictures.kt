package org.opentubex.app.library

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.graphics.Paint
import android.net.Uri
import android.os.Build
import android.util.Base64
import android.util.Log
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.Paint as LayerPaint
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.graphics.createBitmap
import java.io.ByteArrayOutputStream
import java.io.IOException
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import org.opentubex.app.CoreHostActivity
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.design.ButtonVariant
import org.opentubex.app.design.leavesWithArrowKeys
import org.opentubex.app.design.lineWidth
import org.opentubex.app.settings.FormDialog
import org.opentubex.app.design.FtButton
import org.opentubex.app.design.FtSlider
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.Tone
import org.opentubex.app.design.pressSurface
import org.opentubex.app.items.AnyIcon
import org.opentubex.app.items.sheets.lastEmoji
import org.opentubex.app.shell.Toast
import org.opentubex.app.shell.overlays.ShellOverlays

private const val CROPPED_SIZE = 256
private const val MAX_THUMBNAIL_WIDTH = 1280
private const val MAX_THUMBNAIL_HEIGHT = 720
/** The longest data URL that a playlist takes, see src/renderer/helpers/playlist-thumbnails.js. */
private const val MAX_THUMBNAIL_LENGTH = 2_000_000
/** Larger pictures only take memory, as nothing here shows more than this. */
private const val MAX_DECODED_SIZE = 2048

/**
 * Lets the user pick a picture with the system's picker.
 *
 * @param onLoading tells whether a picked one is still being read or handled
 * @param onPicked gets it once it is read, or null when that failed
 */
internal fun pickPicture(scope: CoroutineScope, context: Context, onLoading: (Boolean) -> Unit, onPicked: suspend (Bitmap?) -> Unit) {
    val activity = CoreHostActivity.shown ?: return
    val contract = ActivityResultContracts.OpenDocument()
    activity.startForResult(contract.createIntent(context, arrayOf("image/*"))) { code, data ->
        val uri = (if (code == Activity.RESULT_OK) contract.parseResult(code, data) else null) ?: return@startForResult
        scope.launch {
            onLoading(true)
            try {
                onPicked(readPicture(context, uri))
            } finally {
                onLoading(false)
            }
        }
    }
}

internal fun reportUnreadablePicture() = ShellOverlays.toast(Toast(t("Profile.The selected image could not be loaded"), "circle-exclamation", isImportant = true))

@Serializable
private data class SvgInput(val svg: String)

private suspend fun readPicture(context: Context, uri: Uri): Bitmap? = withContext(Dispatchers.IO) {
    try {
        if (context.contentResolver.getType(uri) == "image/svg+xml") {
            val svg = context.contentResolver.openInputStream(uri)?.use { it.readBytes().decodeToString() }.orEmpty()
            val drawn = Core.call<SvgInput, String>("profiles.drawSvg", SvgInput(svg))
            val bytes = Base64.decode(drawn.substringAfter(','), Base64.DEFAULT)
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
                // Pixels in graphics memory can't be drawn into another bitmap.
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                val largest = maxOf(info.size.width, info.size.height)
                if (largest > MAX_DECODED_SIZE) decoder.setTargetSampleSize((largest + MAX_DECODED_SIZE - 1) / MAX_DECODED_SIZE)
            }
        } else {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
            // Only powers of two count, and others are rounded down to one.
            var sample = 1
            while (maxOf(bounds.outWidth, bounds.outHeight) > MAX_DECODED_SIZE * sample) sample *= 2
            val options = BitmapFactory.Options().apply { inSampleSize = sample }
            context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) }
        }
    } catch (error: IOException) {
        Log.w("Library", "Could not read the picture", error)
        null
    } catch (error: SecurityException) {
        Log.w("Library", "Could not read the picture", error)
        null
    } catch (error: CoreException) {
        Log.w("Library", "Could not draw the picture", error)
        null
    }
}

/** The picture as a playlist keeps its thumbnail, null when it is too large even then. */
internal suspend fun Bitmap.asPlaylistThumbnail(): String? = withContext(Dispatchers.Default) {
    val scale = minOf(1f, MAX_THUMBNAIL_WIDTH / width.toFloat(), MAX_THUMBNAIL_HEIGHT / height.toFloat())
    val shown = if (scale == 1f) this@asPlaylistThumbnail
    else Bitmap.createScaledBitmap(this@asPlaylistThumbnail, (width * scale).roundToInt().coerceAtLeast(1), (height * scale).roundToInt().coerceAtLeast(1), true)
    shown.asDataUrl().takeIf { it.length <= MAX_THUMBNAIL_LENGTH }
}

private fun Bitmap.asDataUrl(): String {
    val bytes = ByteArrayOutputStream()
    @Suppress("DEPRECATION")
    compress(if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Bitmap.CompressFormat.WEBP_LOSSY else Bitmap.CompressFormat.WEBP, 90, bytes)
    return "data:image/webp;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)
}

/**
 * Lets the user drag and zoom a picture until the right part of it shows.
 *
 * @param isRound shows what a circle leaves of it, as profiles have
 * @param onCropped gets the part as a data URL
 */
@Composable
internal fun CropDialog(picture: Bitmap, isRound: Boolean, onClosed: () -> Unit, onCropped: (String) -> Unit) {
    var zoom by remember(picture) { mutableFloatStateOf(1f) }
    // From the middle, in parts of the frame, so that it does not depend on the size it is shown at.
    var offset by remember(picture) { mutableStateOf(Offset.Zero) }
    val image = remember(picture) { picture.asImageBitmap() }
    val fit = 1f / minOf(picture.width, picture.height)
    fun limit(wanted: Offset): Offset {
        val x = (picture.width * fit * zoom - 1f).coerceAtLeast(0f) / 2
        val y = (picture.height * fit * zoom - 1f).coerceAtLeast(0f) / 2
        return Offset(wanted.x.coerceIn(-x, x), wanted.y.coerceIn(-y, y))
    }
    FormDialog(t("Profile.Crop Image"), onClosed, buttons = { close ->
        FtButton(t("Profile.Apply Crop"), {
            onCropped(picture.crop(fit * zoom, offset))
            close()
        }, icon = "scissors", tone = Tone.Primary)
        FtButton(t("Cancel"), close, icon = "xmark", variant = ButtonVariant.Outlined)
    }) {
        Canvas(
            Modifier
                .align(Alignment.CenterHorizontally)
                .widthIn(max = 320.dp)
                .fillMaxWidth()
                .aspectRatio(1f)
                .clip(Otx.shapes.small)
                .pointerInput(picture) {
                    detectTransformGestures { _, pan, change, _ ->
                        zoom = (zoom * change).coerceIn(1f, 4f)
                        offset = limit(offset + pan / size.width.toFloat())
                    }
                }
                .semantics { contentDescription = t("Profile.Crop Image") },
        ) {
            drawCheckerboard(12.dp.toPx())
            val scale = size.width * fit * zoom
            val shown = Size(picture.width * scale, picture.height * scale)
            val start = Offset((size.width - shown.width) / 2, (size.height - shown.height) / 2) + offset * size.width
            drawImage(
                image, dstOffset = IntOffset(start.x.roundToInt(), start.y.roundToInt()), dstSize = IntSize(shown.width.roundToInt(), shown.height.roundToInt()), filterQuality = FilterQuality.Medium,
            )
            if (isRound) {
                val circle = Path().apply { addOval(Rect(Offset.Zero, size)) }
                clipPath(circle, ClipOp.Difference) { drawRect(Color.Black.copy(alpha = 0.45f)) }
                drawCircle(Color.White, size.minDimension / 2 - 1.dp.toPx(), style = Stroke(2.dp.toPx()))
            } else drawRect(Color.White, style = Stroke(2.dp.toPx()))
        }
        FtSlider(
            t("Profile.Zoom"), zoom, { zoom = it; offset = limit(offset) }, 1f..4f, 0.01f, Modifier.align(Alignment.CenterHorizontally).widthIn(max = 320.dp), onPreview = { zoom = it; offset = limit(offset) },
            format = { "%.2f".format(it) },
        )
    }
}

/** @param scale from its pixels to parts of the frame */
private fun Bitmap.crop(scale: Float, offset: Offset): String {
    val side = 1f / scale
    val left = (width - side) / 2 - offset.x * side
    val top = (height - side) / 2 - offset.y * side
    val cropped = createBitmap(CROPPED_SIZE, CROPPED_SIZE)
    val factor = CROPPED_SIZE / side
    android.graphics.Canvas(cropped).drawBitmap(
        this, Matrix().apply { setScale(factor, factor); postTranslate(-left * factor, -top * factor) }, Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG),
    )
    return cropped.asDataUrl()
}

/** Stands for what is transparent. */
internal fun DrawScope.drawCheckerboard(tile: Float) {
    drawRect(Color.White)
    for (row in 0..(size.height / tile).toInt()) for (column in 0..(size.width / tile).toInt()) {
        if ((row + column) % 2 == 0) drawRect(Color(0xFFBBBBBB), Offset(column * tile, row * tile), Size(tile, tile))
    }
}

/**
 * An icon or emoji that can be picked, of which one is selected.
 *
 * @param isSmall for a plainer and smaller one, which still takes the room of a touch target
 */
@Composable
internal fun PictureOption(icon: String, label: String, isSelected: Boolean, isSmall: Boolean = false, onClick: () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val colors = Otx.colors
    val roundness = Otx.shapes.roundness
    val rest = if (isSelected && !isSmall) colors.selected else colors.card
    val style = PressStyle(
        rest, PressStyle.stateLayer(rest, colors.primary, 0.12f), PressStyle.stateLayer(rest, colors.primary, 0.16f), 12.dp * roundness, 8.dp * roundness,
        border = if (isSelected) colors.primary else Color.Transparent, borderWidth = 2.dp, focus = colors.primary, focusContrast = colors.focusContrast,
    )
    Box(
        Modifier
            .size(48.dp)
            .clickable(interactions, indication = null, role = Role.RadioButton, onClick = onClick)
            .semantics {
                contentDescription = label
                selected = isSelected
            }
            .padding(if (isSmall) 4.dp else 0.dp)
            .pressSurface(interactions, style, isSelected),
        Alignment.Center,
    ) {
        val size = if (!isSmall) 28.8.dp else if (icon.startsWith("emoji:")) 26.4.dp else 21.6.dp
        AnyIcon(icon, null, Modifier.size(size), if (!isSelected) colors.text else if (isSmall) colors.primary else colors.onSelected)
    }
}

/** Emoji keep their colors, also as a hint of what can be typed. */
private val GRAY = LayerPaint().apply { colorFilter = ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(0f) }); alpha = 0.4f }

/** A small field for one emoji, with its label above. [onChange] gets null once it is empty. */
@Composable
internal fun EmojiField(emoji: String?, label: String, onChange: (String?) -> Unit, modifier: Modifier = Modifier) = Column(modifier, Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
    EmojiParts(emoji, label, onChange)
}

/** The label and field of an [EmojiField], for whoever places them in another way. */
@Composable
internal fun EmojiParts(emoji: String?, label: String, onChange: (String?) -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val isFocused by interactions.collectIsFocusedAsState()
    val colors = Otx.colors
    val style = TextStyle(colors.text, 24.sp, textAlign = TextAlign.Center)
    Text(label, Modifier.clearAndSetSemantics {}, style = Otx.type.plainSmall)
    BasicTextField(
        emoji.orEmpty(), { text -> if (text.isEmpty()) onChange(null) else lastEmoji(text)?.let(onChange) },
        Modifier
            .size(64.dp, 56.dp)
            .border(if (isFocused) 2.dp else lineWidth(1.dp), if (isFocused) colors.primary else colors.token("input-border-color", colors.border), Otx.shapes.extraSmall)
            .leavesWithArrowKeys()
            .semantics { contentDescription = label },
        textStyle = style, singleLine = true, interactionSource = interactions, cursorBrush = SolidColor(colors.primary),
    ) { field ->
        Box(contentAlignment = Alignment.Center) {
            if (emoji.isNullOrEmpty()) Text(
                "🙂",
                Modifier.clearAndSetSemantics {}.drawWithContent {
                    drawContext.canvas.saveLayer(Rect(Offset.Zero, size), GRAY)
                    drawContent()
                    drawContext.canvas.restore()
                },
                style = style,
            )
            field()
        }
    }
}
