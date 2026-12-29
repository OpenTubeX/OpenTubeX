package org.opentubex.app.shell.organizer

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.opentubex.app.core.Settings
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.shell.Route
import org.opentubex.app.shell.pages.LocalPageScroll
import org.opentubex.app.shell.tabs.HistoryEntry
import org.opentubex.app.shell.tabs.Tab
import org.opentubex.app.shell.tabs.TabStore

private const val MAX_PREVIEWS = 24
private const val PREVIEW_WIDTH = 640
/** A page counts as settled once it has not scrolled for this long. */
private const val SETTLE_MS = 600L

/** What the tabs last showed, for the organizer's cards. Incognito tabs stay in memory only. */
internal object TabPreviews {
    class Preview(val route: String, val image: ImageBitmap)

    private val scope: CoroutineScope = MainScope()
    private val images = mutableStateMapOf<String, Preview>()
    private var folder: File? = null
    /** One after the other, so that a picture that is still being saved does not come back after [clear] or [retain]. */
    private val fileAccess = Dispatchers.IO.limitedParallelism(1)
    private var loading: Job? = null

    fun start(context: Context) {
        folder = File(context.noBackupFilesDir, "native-ui-previews")
        scope.launch { Settings.flow("showTabPreviews", true).collect { enabled -> if (!enabled) clear() } }
    }

    /** The picture of a tab, unless it has moved on to another page. */
    fun get(tab: Tab): ImageBitmap? = images[tab.id]?.takeIf { it.route == tab.entry.route }?.image

    /** Reads the latest saved pictures of the open tabs, when the organizer first opens. */
    fun load(tabs: List<Tab>) {
        val target = folder ?: return
        loading?.cancel()
        loading = scope.launch {
            val latest = withContext(Dispatchers.IO) {
                tabs.filterNot(Tab::isIncognito).map { it to File(target, "${fileName(it.id)}.webp").lastModified() }.sortedByDescending { it.second }
            }
            for ((tab) in latest) {
                if (images.size >= MAX_PREVIEWS) break
                if (tab.id in images) continue
                val image = withContext(fileAccess) {
                    runCatching {
                        val route = File(target, "${fileName(tab.id)}.txt").takeIf(File::exists)?.readText()
                        if (route == tab.entry.route) BitmapFactory.decodeFile(File(target, "${fileName(tab.id)}.webp").path) else null
                    }.getOrNull()
                } ?: continue
                // The tab can close while its picture is read.
                val isKept = TabStore.session?.tab(tab.id) != null || tab.id in TabStore.hiddenTabIds
                if (isKept && tab.id !in images) images[tab.id] = Preview(tab.entry.route, image.asImageBitmap())
            }
        }
    }

    fun put(tab: Tab, route: String, image: ImageBitmap) {
        // A picture can still be on its way when the user turns them off.
        if (!Settings.get("showTabPreviews", true)) return
        images[tab.id] = Preview(route, image)
        while (images.size > MAX_PREVIEWS) images.remove(images.keys.first { it != tab.id })
        val target = folder?.takeUnless { tab.isIncognito } ?: return
        scope.launch(fileAccess) {
            runCatching {
                target.mkdirs()
                File(target, "${fileName(tab.id)}.webp").outputStream().use { stream ->
                    @Suppress("DEPRECATION")
                    val format = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Bitmap.CompressFormat.WEBP_LOSSY else Bitmap.CompressFormat.WEBP
                    image.asAndroidBitmap().compress(format, 70, stream)
                }
                File(target, "${fileName(tab.id)}.txt").writeText(route)
            }
        }
    }

    /** Forgets the pictures of closed tabs. Those that turning tabs off hid keep theirs. */
    fun retain(tabIds: Set<String>) {
        val kept = tabIds + TabStore.hiddenTabIds
        images.keys.retainAll(kept)
        val target = folder ?: return
        val names = kept.mapTo(HashSet(), ::fileName)
        scope.launch(fileAccess) {
            target.listFiles()?.filter { it.nameWithoutExtension !in names }?.forEach(File::delete)
        }
    }

    /** The bytes of the saved pictures, for the storage settings. */
    suspend fun size(): Long = withContext(fileAccess) { folder?.listFiles().orEmpty().sumOf(File::length) }

    /** For the button that clears cached images, in the storage settings, and once the user turns the pictures off. */
    suspend fun clear() {
        loading?.cancel()
        images.clear()
        withContext(fileAccess) { folder?.deleteRecursively() }
    }
}

/** The IDs of synced tabs come from other devices, so they must not lead out of the folder. */
private fun fileName(tabId: String) = Uri.encode(tabId)

/** Videos draw on a surface of their own, which pictures of the page leave out, so their tabs show the thumbnail. */
private fun showsVideo(route: String) = Route(route).path.let { it.startsWith("/watch/") || it == "/external-media" }

/** Takes a picture of the page once it has settled, for the tab's card. */
@Composable
internal fun Modifier.capturesPreview(tab: Tab, entry: HistoryEntry, isActive: Boolean): Modifier {
    val enabled by rememberSetting("showTabPreviews", true)
    if (!enabled || !isActive || showsVideo(entry.route)) return this
    val layer = rememberGraphicsLayer()
    val scroll = LocalPageScroll.current
    LaunchedEffect(entry.key, entry.route, tab.isLoading, scroll) {
        if (tab.isLoading) return@LaunchedEffect
        // The number is not a key of the effect, as every step of a scroll would compose the page's surroundings again.
        snapshotFlow { scroll.changes }.collectLatest {
            delay(SETTLE_MS)
            val image = runCatching { layer.toImageBitmap() }.getOrNull() ?: return@collectLatest
            val small = withContext(Dispatchers.Default) { image.toPreview() } ?: return@collectLatest
            TabPreviews.put(tab, entry.route, small)
        }
    }
    return drawWithContent {
        layer.record { this@drawWithContent.drawContent() }
        drawLayer(layer)
    }
}

/** The top of the page in 16:9, small enough for a card. */
private fun ImageBitmap.toPreview(): ImageBitmap? = runCatching {
    val source = asAndroidBitmap()
    val software = if (source.config == Bitmap.Config.HARDWARE) source.copy(Bitmap.Config.ARGB_8888, false) else source
    val height = minOf(software.height, software.width * 9 / 16)
    val cropped = Bitmap.createBitmap(software, 0, 0, software.width, height)
    if (cropped.width <= PREVIEW_WIDTH) cropped.asImageBitmap()
    else Bitmap.createScaledBitmap(cropped, PREVIEW_WIDTH, PREVIEW_WIDTH * cropped.height / cropped.width, true).asImageBitmap()
}.getOrNull()
