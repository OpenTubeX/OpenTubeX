package org.opentubex.app.settings

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import java.io.IOException
import java.io.OutputStream
import java.util.Base64
import java.util.UUID
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import org.opentubex.app.CoreHostActivity
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.t
import org.opentubex.app.shell.tabs.decodePath

/** A file that the core made for the user to save, see src/nativeCore/api/settingsFiles.js. */
@Serializable
internal class FileOffer(val id: Long, val fileName: String, val mimeType: String, val size: Long = 0)

@Serializable
internal class PickedFile(val uri: String, val name: String)

@Serializable
private class OfferPart(val id: Long, val offset: Long)

@Serializable
private class OfferEnd(val id: Long, val saved: Boolean, val error: String? = null)

/**
 * Copies an offered file to where the user wants it. When that fails, nothing of
 * it stays, as a part of a backup would pass for a whole one. A file that did not
 * open can still be an older backup, which the user only wanted to replace.
 */
internal suspend fun copyOffer(offer: FileOffer, open: () -> OutputStream?, delete: () -> Unit) {
    val output = open() ?: throw IOException(offer.fileName)
    try {
        output.use {
            var offset = 0L
            while (true) {
                val part = Core.call<OfferPart, String>("settings.readOffer", OfferPart(offer.id, offset))
                if (part.isEmpty()) break
                val bytes = Base64.getDecoder().decode(part)
                it.write(bytes)
                offset += bytes.size
            }
        }
    } catch (error: Exception) {
        runCatching(delete).onFailure { Log.e("OpenTubeXSettings", "The incomplete ${offer.fileName} stays", it) }
        throw error
    }
}

/** What waits for the result of another activity. Android can replace the app's activity meanwhile, and gives the result to the new one. */
private class Request<Input, Output>(private val contract: ActivityResultContract<Input, Output>) {
    // A counter would start over with the process, and get the result that a request of the last one left behind.
    private val key = "settings-${UUID.randomUUID()}"
    private var launcher: ActivityResultLauncher<Input>? = null
    val result = CompletableDeferred<Output>()

    fun register(registry: ActivityResultRegistry): ActivityResultLauncher<Input> {
        val next = registry.register(key, contract) { result.complete(it) }
        launcher = next
        return next
    }

    fun unregister() {
        launcher?.unregister()
    }

    fun cancel() {
        result.complete(contract.parseResult(Activity.RESULT_CANCELED, null))
    }
}

/** The pickers of the system. Main thread only. */
internal class SettingsFiles(private val context: Context) {
    /** Starts another activity and waits for what the user does there. Without the app's own activity, that is as if the user left it. */
    suspend fun <Input, Output> ask(contract: ActivityResultContract<Input, Output>, input: Input): Output {
        val activity = CoreHostActivity.shown as? ComponentActivity ?: return contract.parseResult(Activity.RESULT_CANCELED, null)
        val request = Request(contract)
        requests += request
        try {
            request.register(activity.activityResultRegistry).launch(input)
            return request.result.await()
        } finally {
            requests -= request
            request.unregister()
        }
    }

    suspend fun open(vararg types: String = arrayOf("*/*")): PickedFile? =
        ask(ActivityResultContracts.OpenDocument(), arrayOf(*types))?.let { PickedFile(it.toString(), nameOf(it)) }

    suspend fun openSeveral(vararg types: String = arrayOf("*/*")): List<PickedFile> =
        ask(ActivityResultContracts.OpenMultipleDocuments(), arrayOf(*types)).map { PickedFile(it.toString(), nameOf(it)) }

    fun copy(label: String, text: String) = context.copyText(label, text)

    /** A folder that the app may keep writing to, as the address that the folder settings hold. */
    suspend fun folder(): String? {
        val uri = ask(ActivityResultContracts.OpenDocumentTree(), null) ?: return null
        context.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        return uri.toString()
    }

    /** Lets the user choose where the file goes, and copies it there. The core tells the user how that went. */
    suspend fun save(offer: FileOffer) {
        val target = try {
            ask(ActivityResultContracts.CreateDocument(offer.mimeType), offer.fileName)
        } catch (error: ActivityNotFoundException) {
            return end(offer, error.message ?: error.toString())
        }
        if (target == null) return end(offer, null)
        try {
            withContext(Dispatchers.IO) {
                val files = context.contentResolver
                copyOffer(offer, open = { files.openOutputStream(target, "wt") }, delete = { DocumentsContract.deleteDocument(files, target) })
            }
        } catch (error: IOException) {
            return end(offer, error.message ?: error.toString())
        } catch (error: SecurityException) {
            return end(offer, error.message ?: error.toString())
        } catch (error: CoreException) {
            // The core would tell the user, but its page has ended.
            throw if (error.isRestart) CoreException(t("Settings.Data Settings.Unable to write file")) else error
        }
        Core.call<OfferEnd, JsonElement>("settings.closeOffer", OfferEnd(offer.id, saved = true))
    }

    private suspend fun end(offer: FileOffer, error: String?) {
        Core.call<OfferEnd, JsonElement>("settings.closeOffer", OfferEnd(offer.id, saved = false, error))
    }

    private suspend fun nameOf(uri: Uri): String = withContext(Dispatchers.IO) {
        runCatching {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
        }.getOrNull() ?: uri.lastPathSegment?.substringAfterLast('/') ?: "file"
    }

    companion object {
        private val requests = ArrayList<Request<*, *>>()

        /** Passes the open requests on to an activity that Android created in place of the one that made them. */
        fun moveRequests(registry: ActivityResultRegistry) = requests.toList().forEach { it.register(registry) }

        /** The activity that made the open requests is gone for good, and their results with it. */
        fun cancelRequests() = requests.toList().forEach { it.cancel() }
    }
}

/** A folder that the system's picker returned, as the path that people know. */
internal fun displayPath(value: String): String {
    val downloads = value.startsWith("content://com.android.providers.downloads.documents/")
    if (!downloads && !value.startsWith("content://com.android.externalstorage.documents/")) return value
    val id = DOCUMENT_ID.find(value.substringBefore('?'))?.groupValues?.get(1)?.let(::decodePath) ?: return value
    if (downloads) {
        // The Downloads root, or an ID that holds the path in the file system.
        if (id == "downloads") return "/sdcard/Download"
        if (!id.startsWith("raw:/")) return value
        val path = id.removePrefix("raw:")
        val shared = "/storage/emulated/0"
        return if (path == shared || path.startsWith("$shared/")) "/sdcard" + path.removePrefix(shared) else path
    }
    val volume = id.substringBefore(':', "")
    if (volume != "primary" && !VOLUME.matches(volume)) return value
    return "${if (volume == "primary") "/sdcard" else "/storage/$volume"}/${id.substringAfter(':')}"
}

private val DOCUMENT_ID = Regex("/(?:document|tree)/([^/]+)$")
private val VOLUME = Regex("[0-9a-fA-F]+(?:-[0-9a-fA-F]+)+")
