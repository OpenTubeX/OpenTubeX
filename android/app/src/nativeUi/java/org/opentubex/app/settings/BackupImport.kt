package org.opentubex.app.settings

import android.content.Context
import android.net.Uri
import android.util.Log
import androidx.core.util.AtomicFile
import java.io.File
import java.io.IOException
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerializationException
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.CoreTransport
import org.opentubex.app.core.t

/**
 * Imports a complete backup, which can take minutes for a large library. Android
 * ends the process when the user swipes the app away, and the core's page when
 * memory runs out. So a copy of the file stays until the import is done, and the
 * import goes on with the next page or at the next start. It leaves out the
 * settings, profiles and playlists once they are saved, as the user can have
 * changed them since. The rest merges with what was imported already.
 */
internal class BackupImport(private val context: Context) {
    @Serializable
    private class Plan(val sections: List<String>, val attempts: Int = 0)

    // Capacitor's local server, through which the core reads it, serves no other private folder.
    private val copy = File(context.filesDir, "backup-import.zip")
    private val plan = AtomicFile(File(context.noBackupFilesDir, "backup-import.json"))

    /** Imports the [sections] of the backup that the core has open from [file]. Returns whether that worked, else the core told why. */
    suspend fun start(file: PickedFile, sections: Set<String>): Boolean {
        val input = SectionsInput(sections.toList())
        if (withContext(Dispatchers.IO) { canKeep(file, input.sections) }) return finish() == true
        // The core still has what it read, so only an interruption loses the rest.
        clear()
        return Core.call<SectionsInput, Boolean?>("settings.importBackup", input) ?: throw CoreException(t("Settings.Data Settings.Unable to read file"))
    }

    private fun canKeep(file: PickedFile, sections: List<String>): Boolean = try {
        val content = context.contentResolver.openInputStream(Uri.parse(file.uri)) ?: throw IOException(file.name)
        content.use { input -> copy.outputStream().use(input::copyTo) }
        save(Plan(sections))
        true
    } catch (error: Exception) {
        // The app that offered the file can take it back.
        if (error !is IOException && error !is SecurityException) throw error
        Log.w("OpenTubeXSettings", "The backup cannot be kept for later", error)
        false
    }

    /** Goes on with an import that the end of the app interrupted, if there is one. */
    suspend fun resume() {
        // A copy without a plan is one that the end of the app cut off.
        if (finish() == null) clear()
    }

    /** Null without an import to finish. */
    private suspend fun finish(): Boolean? {
        while (true) {
            val next = withContext(Dispatchers.IO) { read() } ?: return null
            // A file that ends the app or the page every time must not do so at each start.
            if (next.attempts == MAX_ATTEMPTS) {
                clear()
                throw CoreException(t("Settings.Data Settings.Backup import incomplete"))
            }
            withContext(Dispatchers.IO) { save(Plan(next.sections, next.attempts + 1)) }
            try {
                return importAndTrack(next.sections).also { clear() }
            } catch (error: CoreException) {
                if (error.isRestart) continue
                clear()
                throw error
            }
        }
    }

    private suspend fun importAndTrack(sections: List<String>): Boolean = coroutineScope {
        val basics = launch(start = CoroutineStart.UNDISPATCHED) {
            CoreTransport.events.first { it.name == "settings.backupBasicsImported" }
            withContext(Dispatchers.IO) { save(Plan(sections - BASICS)) }
        }
        try {
            import(SectionsInput(sections))
        } finally {
            basics.cancelAndJoin()
        }
    }

    private suspend fun import(input: SectionsInput): Boolean {
        Core.call<SectionsInput, Boolean?>("settings.importBackup", input)?.let { return it }
        // This page is not the one that opened the file.
        Core.call<FileInput, OpenBackup?>("settings.openBackup", FileInput(PickedFile(Uri.fromFile(copy).toString(), copy.name)))
        return Core.call<SectionsInput, Boolean?>("settings.importBackup", input) == true
    }

    private fun read(): Plan? = try {
        if (plan.baseFile.exists()) Core.json.decodeFromString<Plan>(plan.readFully().decodeToString()) else null
    } catch (error: SerializationException) {
        Log.w("OpenTubeXSettings", "The interrupted import is unreadable", error)
        delete()
        null
    }

    private fun save(value: Plan) {
        val stream = plan.startWrite()
        try {
            stream.write(Core.json.encodeToString(Plan.serializer(), value).encodeToByteArray())
            plan.finishWrite(stream)
        } catch (error: IOException) {
            plan.failWrite(stream)
            throw error
        }
    }

    private suspend fun clear() = withContext(Dispatchers.IO) { delete() }

    private fun delete() {
        plan.delete()
        copy.delete()
    }

    private companion object {
        const val MAX_ATTEMPTS = 3
        val BASICS = setOf("profiles", "playlists", "settings")
    }
}
