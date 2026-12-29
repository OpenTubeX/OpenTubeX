package org.opentubex.app.player.menu

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract
import android.util.Base64
import android.util.Log
import androidx.core.content.FileProvider
import androidx.core.graphics.createBitmap
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import kotlin.coroutines.resume
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import org.opentubex.app.ShownActivity
import org.opentubex.app.core.Core
import org.opentubex.app.core.Settings
import org.opentubex.app.core.t
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.model.PlayerModel
import org.opentubex.app.player.stage.VideoSurface
import org.opentubex.app.shell.Toast
import org.opentubex.app.shell.overlays.ShellOverlays

/** Pictures of the video in its own size, without captions, zoom and controls. */
internal object Screenshots {
    private const val TAG = "OpenTubeXScreenshot"
    private const val CLIPBOARD_PREFIX = "copied-screenshot-"
    private const val CLIPBOARD_FILES = 10
    private val scope: CoroutineScope = MainScope()

    fun take(activity: Activity, model: PlayerModel) {
        val controller = model.controller
        val state = controller.state.value
        val size = state.video ?: return
        scope.launch {
            try {
                val picture = capture(size) ?: throw IOException("The picture is not available")
                val mode = Settings.get("screenshotMode", "prompt_folder")
                val isPlaying = state.isPlaybackIntended
                if (mode == "clipboard") copy(activity, picture)
                else {
                    val format = Format.of(Settings.get("screenshotFormat", "png"))
                    val name = Core.call<NameInput, String>("player.screenshotName", NameInput(model.page.run { externalUrl.ifEmpty { videoId } }, controller.position)) + "." + format.extension
                    val asksForFile = mode != "default_folder"
                    val saved = Settings.get("screenshotFolderPath", "").takeIf { !asksForFile && it.startsWith("content://") }
                    // Choosing a place covers the video.
                    if (saved == null) controller.pause(isBrief = true)
                    val target = try {
                        if (asksForFile) ask(activity, name, format.mimeType)
                        else (saved?.let(Uri::parse) ?: chooseFolder(activity))?.let { withContext(Dispatchers.IO) { createIn(activity, it, name, format.mimeType) } }
                    } finally {
                        if (saved == null && isPlaying) controller.play()
                    }
                    if (target == null) return@launch
                    val bytes = format.encode(activity, picture)
                    withContext(Dispatchers.IO) {
                        (activity.contentResolver.openOutputStream(target) ?: throw IOException("The file cannot be written")).use { it.write(bytes) }
                    }
                    ShellOverlays.toast(Toast(t("Screenshot Success"), "file-image"))
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                Log.w(TAG, "The screenshot failed", error)
                ShellOverlays.toast(Toast(t("Screenshot Error", "error" to error.message.orEmpty()), "circle-exclamation"))
            }
        }
    }

    /** The frame that shows, null when nothing does. */
    suspend fun capture(size: PlayerState.VideoSize): Bitmap? {
        val picture = createBitmap(size.width, size.height)
        return picture.takeIf { VideoSurface.copyInto(it) }
    }

    private suspend fun copy(context: Context, picture: Bitmap) {
        val file = withContext(Dispatchers.IO) {
            // Another app may read a picture long after it was pasted, so a newer one must not replace it.
            context.cacheDir.listFiles { _, name -> name.startsWith(CLIPBOARD_PREFIX) }.orEmpty().sortedByDescending(File::lastModified).drop(CLIPBOARD_FILES - 1).forEach(File::delete)
            File.createTempFile(CLIPBOARD_PREFIX, ".png", context.cacheDir).also { file -> file.outputStream().use { picture.compress(Bitmap.CompressFormat.PNG, 100, it) } }
        }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newUri(context.contentResolver, "screenshot", uri))
        ShellOverlays.toast(Toast(t("Screenshot Clipboard Success"), "copy"))
    }

    private suspend fun ask(activity: Activity, name: String, mimeType: String): Uri? {
        val host = activity as? ShownActivity ?: return null
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(mimeType).putExtra(Intent.EXTRA_TITLE, name)
        return suspendCancellableCoroutine { result -> host.startForResult(intent) { _, data -> if (result.isActive) result.resume(data?.data) } }
    }

    /** Asks once for the folder of all screenshots, and keeps it. */
    private suspend fun chooseFolder(activity: Activity): Uri? {
        val host = activity as? ShownActivity ?: return null
        val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(flags or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        val folder = suspendCancellableCoroutine<Uri?> { result -> host.startForResult(intent) { _, data -> if (result.isActive) result.resume(data?.data) } } ?: return null
        activity.contentResolver.takePersistableUriPermission(folder, flags)
        Settings.update("screenshotFolderPath", folder.toString())
        return folder
    }

    private fun createIn(context: Context, folder: Uri, name: String, mimeType: String): Uri {
        val parent = DocumentsContract.buildDocumentUriUsingTree(folder, DocumentsContract.getTreeDocumentId(folder))
        return DocumentsContract.createDocument(context.contentResolver, parent, mimeType, name) ?: throw IOException("The folder does not take the file")
    }

    private class Format(val extension: String, val mimeType: String, /** Null for JPEG XL, which only the core can write. */ private val compress: Bitmap.CompressFormat?) {
        suspend fun encode(context: Context, picture: Bitmap): ByteArray {
            val quality = Settings.get("screenshotQuality", 95).coerceIn(0, 100)
            if (compress != null) return withContext(Dispatchers.IO) { ByteArrayOutputStream().also { picture.compress(compress, quality, it) }.toByteArray() }
            // Of its own, as another screenshot can be on its way.
            val file = withContext(Dispatchers.IO) { File.createTempFile("screenshot-jxl-", ".png", context.cacheDir) }
            try {
                withContext(Dispatchers.IO) { file.outputStream().use { picture.compress(Bitmap.CompressFormat.PNG, 100, it) } }
                return Base64.decode(Core.call<JxlInput, String>("player.encodeJxl", JxlInput(file.path, quality)), Base64.DEFAULT)
            } finally {
                withContext(NonCancellable + Dispatchers.IO) { file.delete() }
            }
        }

        companion object {
            fun of(name: String): Format = when (name) {
                "jpeg", "jpg" -> Format(name, "image/jpeg", Bitmap.CompressFormat.JPEG)
                "webp" -> Format(
                    "webp", "image/webp",
                    @Suppress("DEPRECATION") if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Bitmap.CompressFormat.WEBP_LOSSY else Bitmap.CompressFormat.WEBP,
                )
                "jxl" -> Format("jxl", "image/jxl", null)
                else -> Format("png", "image/png", Bitmap.CompressFormat.PNG)
            }
        }
    }

    @Serializable private class JxlInput(val path: String, val quality: Int)
    @Serializable private class NameInput(val videoId: String, val seconds: Double)
}
