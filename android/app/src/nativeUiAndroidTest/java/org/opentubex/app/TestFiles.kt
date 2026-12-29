package org.opentubex.app

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import androidx.documentfile.provider.DocumentFile
import androidx.test.platform.app.InstrumentationRegistry
import java.io.ByteArrayOutputStream
import java.util.UUID
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream
import org.junit.rules.ExternalResource

/**
 * Files in the folder of another app, and the user who picks them. The system's picker looks different on every device,
 * so this answers the app in its place: with [picked] when the app opens a file, and with a new one when it saves one.
 *
 *     @get:Rule internal val files = TestFiles()
 */
internal class TestFiles : ExternalResource() {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private lateinit var folder: DocumentFile

    /** What the user picks when the app asks for a file. Null cancels. */
    @Volatile var picked: Uri? = null
    /** What the app saved last. */
    @Volatile var saved: DocumentFile? = null
        private set

    private val user = object : Instrumentation.ActivityMonitor() {
        override fun onStartActivity(intent: Intent): Instrumentation.ActivityResult? {
            val uri = when (intent.action) {
                Intent.ACTION_OPEN_DOCUMENT -> picked
                Intent.ACTION_CREATE_DOCUMENT -> folder.createFile(intent.type!!, intent.getStringExtra(Intent.EXTRA_TITLE)!!).also { saved = it }?.uri
                else -> return null
            }
            return if (uri == null) Instrumentation.ActivityResult(Activity.RESULT_CANCELED, null) else Instrumentation.ActivityResult(Activity.RESULT_OK, Intent().setData(uri))
        }
    }

    override fun before() {
        val authority = "${instrumentation.context.packageName}.documents"
        val root = DocumentsContract.buildTreeDocumentUri(authority, "root")
        YtDlpDownloadsTest.grant(context, root)
        folder = DocumentFile.fromTreeUri(context, root)!!.createDirectory(UUID.randomUUID().toString())!!
        instrumentation.addMonitor(user)
    }

    override fun after() {
        instrumentation.removeMonitor(user)
        folder.delete()
    }

    fun add(name: String, content: ByteArray): Uri {
        val file = folder.createFile("application/octet-stream", name)!!
        context.contentResolver.openOutputStream(file.uri)!!.use { it.write(content) }
        return file.uri
    }

    fun read(file: DocumentFile): ByteArray = context.contentResolver.openInputStream(file.uri)!!.use { it.readBytes() }
}

internal fun zip(files: Map<String, String>): ByteArray {
    val bytes = ByteArrayOutputStream()
    ZipOutputStream(bytes).use { zip ->
        for ((name, content) in files) {
            zip.putNextEntry(ZipEntry(name))
            zip.write(content.encodeToByteArray())
        }
    }
    return bytes.toByteArray()
}

internal fun unzip(bytes: ByteArray): Map<String, String> = ZipInputStream(bytes.inputStream()).use { zip ->
    generateSequence(zip::getNextEntry).associate { it.name to zip.readBytes().decodeToString() }
}
