package org.opentubex.app.settings

import java.io.File
import java.io.IOException
import java.util.Base64
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.FakeCore

class CopyOfferTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val content = ByteArray(1000) { it.toByte() }
    private val target get() = File(folder.root, "backup.zip")

    @After
    fun disconnect() = Core.disconnect()

    private suspend fun copy() = copyOffer(FileOffer(1, "backup.zip", "application/zip"), target::outputStream) { target.delete() }

    private fun parts(beforePart: (offset: Int) -> Unit) = FakeCore { _, input ->
        val offset = input["offset"]?.jsonPrimitive?.long?.toInt() ?: 0
        beforePart(offset)
        JsonPrimitive(Base64.getEncoder().encodeToString(content.copyOfRange(offset, minOf(offset + 300, content.size))))
    }

    @Test
    fun aBackupIsWhole() = runBlocking {
        parts {}.connect()
        copy()
        assertTrue(target.readBytes().contentEquals(content))
    }

    @Test
    fun nothingStaysOfABackupThatIsCutOff() = runBlocking {
        parts { offset -> if (offset > 0) Core.disconnect() }.connect()
        val error = runCatching { copy() }.exceptionOrNull()
        assertTrue(error is CoreException && error.isRestart)
        assertFalse(target.exists())
    }

    /** The user can pick an older backup to replace, on a drive that is offline by then. */
    @Test
    fun aFileThatDoesNotOpenStays() = runBlocking {
        parts {}.connect()
        target.writeText("older backup")
        val error = runCatching { copyOffer(FileOffer(1, "backup.zip", "application/zip"), { throw IOException("Offline") }) { target.delete() } }.exceptionOrNull()
        assertEquals("Offline", error?.message)
        assertEquals("older backup", target.readText())
    }
}
