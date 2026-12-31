package org.opentubex.app.player.controls

import android.content.Context
import android.graphics.Bitmap
import android.util.Log
import android.util.LruCache
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import coil3.BitmapImage
import coil3.SingletonImageLoader
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.toBitmap
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.opentubex.app.PlayerPlatform
import org.opentubex.app.player.engine.source.DataUri

/** Small pictures of the whole video, which the core lists as WebVTT with `sheet.jpg#xywh=x,y,w,h`. */
class Storyboard(val frames: List<Frame>) {
    class Frame(val index: Int, val start: Double, val end: Double, val sheet: String, val offset: IntOffset, val size: IntSize) {
        val duration get() = end - start
        val aspectRatio get() = size.width.toFloat() / size.height
    }

    fun at(time: Double): Frame? {
        var low = 0
        var high = frames.size
        while (low < high) {
            val middle = (low + high) ushr 1
            if (frames[middle].start <= time) low = middle + 1 else high = middle
        }
        return frames.getOrNull(low - 1)
    }

    /** The picture closest to a moment. Each one shows the video at its start, and [at] returns it until the next one starts. */
    fun nearest(time: Double): Frame? {
        val frame = at(time) ?: return null
        // There can be a gap before the next one, where a sheet is missing.
        val next = frames.getOrNull(frame.index + 1) ?: return frame
        return if (next.start - time < time - frame.start) next else frame
    }

    companion object {
        private val TIMING = Regex("""((?:\d+:)?\d+:\d+(?:\.\d+)?)\s*-->\s*((?:\d+:)?\d+:\d+(?:\.\d+)?)""")
        private val PLACE = Regex("""#xywh=(\d+),(\d+),(\d+),(\d+)""")

        /** @param base the address of the file, for sheets that are named relative to it */
        fun parse(text: String, base: String? = null, length: Double = Double.MAX_VALUE): Storyboard {
            val frames = ArrayList<Frame>()
            for (block in text.replace("\r\n", "\n").split(Regex("\n{2,}"))) {
                val lines = block.lines()
                val timing = lines.firstNotNullOfOrNull { TIMING.find(it) } ?: continue
                val address = lines.lastOrNull(String::isNotBlank)?.trim() ?: continue
                val place = PLACE.find(address) ?: continue
                val start = seconds(timing.groupValues[1])
                val end = seconds(timing.groupValues[2])
                // Sheets are full of empty frames behind the end of the video.
                if (end <= start || start >= length) continue
                val (x, y, width, height) = place.destructured
                if (width.toInt() == 0 || height.toInt() == 0) continue
                val sheet = address.substringBefore('#').let { if (base == null || it.startsWith("http")) it else java.net.URI(base).resolve(it).toString() }
                frames += Frame(frames.size, start, end, sheet, IntOffset(x.toInt(), y.toInt()), IntSize(width.toInt(), height.toInt()))
            }
            return Storyboard(frames)
        }

        private fun seconds(time: String) = time.split(':').fold(0.0) { total, part -> total * 60 + part.toDouble() }

        /** @param source an address or a `data:` URI */
        internal suspend fun load(source: String, length: Double): Storyboard = withContext(Dispatchers.IO) {
            if (DataUri.isDataUri(source)) return@withContext parse(DataUri.text(source), length = length)
            PlayerPlatform.googleVideoClient.newCall(Request.Builder().url(source).build()).execute().use { response ->
                if (!response.isSuccessful) throw IOException("HTTP ${response.code}")
                parse(response.body.string(), source, length)
            }
        }
    }
}

/** Loads the sheets that something draws, and keeps the last ones of them. */
@Stable
class StoryboardSheets internal constructor(private val context: Context, private val scope: CoroutineScope, maximum: Int) {
    private val shown = mutableStateMapOf<String, ImageBitmap>()
    private val kept = object : LruCache<String, ImageBitmap>(maximum) {
        override fun entryRemoved(evicted: Boolean, key: String, old: ImageBitmap, new: ImageBitmap?) {
            if (evicted) shown.remove(key)
        }
    }
    private val loading = HashSet<String>()

    /** Null until it has loaded, which this starts. */
    fun get(address: String): ImageBitmap? {
        val image = shown[address]
        if (image != null) kept.get(address) else load(address)
        return image
    }

    private fun load(address: String) {
        if (!loading.add(address)) return
        scope.launch {
            try {
                val request = ImageRequest.Builder(context).data(address).allowHardware(true).build()
                val image = (SingletonImageLoader.get(context).execute(request) as? SuccessResult)?.image ?: return@launch
                val bitmap: Bitmap = (image as? BitmapImage)?.bitmap ?: image.toBitmap()
                val sheet = bitmap.asImageBitmap()
                shown[address] = sheet
                kept.put(address, sheet)
            } finally {
                loading.remove(address)
            }
        }
    }
}

@Composable
internal fun rememberStoryboard(source: String?, length: Double): Storyboard? = produceState<Storyboard?>(null, source, length > 0) {
    value = null
    if (source == null) return@produceState
    value = try {
        Storyboard.load(source, if (length > 0) length else Double.MAX_VALUE).takeIf { it.frames.isNotEmpty() }
    } catch (error: CancellationException) {
        throw error
    } catch (error: Exception) {
        Log.w("OpenTubeXPlayer", "The preview pictures cannot be loaded", error)
        null
    }
}.value

@Composable
internal fun rememberStoryboardSheets(storyboard: Storyboard?, maximum: Int = 12): StoryboardSheets {
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    return remember(storyboard) { StoryboardSheets(context, scope, maximum) }
}
