package org.opentubex.app.design

import android.content.Context
import android.util.Log
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Matrix
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.PathOperation
import androidx.compose.ui.graphics.vector.PathParser
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.FutureTask
import org.opentubex.app.BuildConfig
import org.opentubex.app.R

/** A set of glyphs for the names of src/renderer/icons/iconMap.json. [id] is its value in the icon pack setting. */
enum class IconPack(val id: String, internal val resource: Int) {
    Material("material", R.raw.icons_material),
    Remix("remix", R.raw.icons_remix);

    companion object {
        fun of(id: String) = entries.firstOrNull { it.id == id } ?: Material
    }
}

/** Shapes on a grid of 24 × 24, drawn over each other in one color. */
@Immutable
class Glyph internal constructor(internal val layers: List<Layer>) {
    internal class Layer(val path: Path, val alpha: Float)

    private val pictures = HashMap<Int, ImageBitmap>()

    /** The glyph in black, [side] pixels wide. Icons come in few sizes, so all of them stay. */
    internal fun picture(side: Int): ImageBitmap = pictures.getOrPut(side) {
        ImageBitmap(side, side).also { image ->
            val canvas = Canvas(image)
            canvas.scale(side / GRID, side / GRID)
            for (layer in layers) canvas.drawPath(layer.path, Paint().apply { alpha = layer.alpha })
        }
    }

    internal companion object {
        const val GRID = 24f
    }
}

/**
 * The glyphs of the icon packs, which _scripts/android/icons.mjs writes. Each
 * line of a pack has the names of a glyph and its layers, separated by tabs. A
 * layer is its options, a colon, and SVG path data. The options end with `;`:
 * `e` fills by the even-odd rule, `a` sets the alpha, `m` is an SVG matrix, and
 * `x` cuts the shape out of the layers before it instead of drawing it.
 *
 * Names with the prefix `player:` are the glyphs of the player's controls, which
 * every pack shares.
 */
object Icons {
    private const val TAG = "OpenTubeXIcons"

    private class Pack(val lines: Map<String, String>) {
        val glyphs = ConcurrentHashMap<String, Glyph>()
    }

    private const val PLAYER = "player:"

    /** By their resources. */
    private val packs = ConcurrentHashMap<Int, FutureTask<Pack>>()
    private lateinit var application: Context
    var current by mutableStateOf(IconPack.Material)
        private set

    /** Shows this pack. */
    internal fun select(context: Context, pack: IconPack) {
        load(context, pack)
        current = pack
    }

    /** Reads a pack in the background, so that it is ready when its icons first draw. */
    fun load(context: Context, pack: IconPack) {
        application = context.applicationContext
        for (resource in listOf(pack.resource, R.raw.icons_player)) {
            if (packs.containsKey(resource)) continue
            val task = FutureTask { read(resource) }
            if (packs.putIfAbsent(resource, task) == null) Thread(task, "opentubex-icons").start()
        }
    }

    /**
     * The glyph of an icon name. Icons that the shared code names with a prefix
     * keep it: `fab:youtube` is the brand's logo, and `far:bookmark` an outline.
     */
    fun glyph(name: String, pack: IconPack = current): Glyph? {
        val resource = if (name.startsWith(PLAYER)) R.raw.icons_player else pack.resource
        val task = packs[resource] ?: FutureTask { read(resource) }.let { packs.putIfAbsent(resource, it) ?: it }
        // Only runs here when nothing asked for the pack before.
        task.run()
        val loaded = task.get()
        loaded.glyphs[name]?.let { return it }
        val line = loaded.lines[name] ?: loaded.lines[name.substringAfter(':')]
        if (line == null) {
            // Names also come from data of other versions, so this is only an error of the app while it is developed.
            if (BuildConfig.DEBUG) Log.e(TAG, "No icon $name")
            return null
        }
        return parse(line).also { loaded.glyphs[name] = it }
    }

    private fun read(resource: Int): Pack {
        val lines = HashMap<String, String>(512)
        application.resources.openRawResource(resource).bufferedReader().useLines { all ->
            for (line in all) {
                val names = line.substringBefore('\t')
                val layers = line.substring(names.length + 1)
                for (name in names.split(',')) lines[name] = layers
            }
        }
        return Pack(lines)
    }

    private fun parse(line: String): Glyph {
        val layers = ArrayList<Glyph.Layer>()
        for (part in line.split('\t')) {
            val path = PathParser().parsePathString(part.substringAfter(':')).toPath()
            var alpha = 1f
            var cuts = false
            for (option in part.substringBefore(':').split(';')) {
                when (option.firstOrNull()) {
                    'e' -> path.fillType = PathFillType.EvenOdd
                    'a' -> alpha = option.substring(1).toFloat()
                    'x' -> cuts = true
                    'm' -> path.transform(matrixOf(option.substring(1).split(',').map(String::toFloat)))
                }
            }
            if (cuts) {
                layers.replaceAll { Glyph.Layer(Path.combine(PathOperation.Difference, it.path, path), it.alpha) }
            } else {
                layers += Glyph.Layer(path, alpha)
            }
        }
        return Glyph(layers)
    }

    /** [values] as in SVG's `matrix(a b c d e f)`. */
    private fun matrixOf(values: List<Float>) = Matrix().apply {
        this[0, 0] = values[0]
        this[0, 1] = values[1]
        this[1, 0] = values[2]
        this[1, 1] = values[3]
        this[3, 0] = values[4]
        this[3, 1] = values[5]
    }
}
