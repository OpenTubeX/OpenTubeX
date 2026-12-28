package org.opentubex.app.core

import android.content.Context
import android.os.SystemClock
import android.util.Log
import androidx.core.util.AtomicFile
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.transformLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull

/**
 * What the page on screen showed when the user last left the app. The next
 * start shows it at once, until the core has loaded and its values replace it.
 */
object LastPage {
    private const val TAG = "LastPage"
    /** As many entries of a list as fit on the first screens. */
    private const val KEPT_ITEMS = 30
    private const val MAX_LENGTH = 300_000
    /** Pages close their slices when the app leaves the screen, shortly before [save]. */
    private const val LEAVING_MS = 1_000L
    /** By then the page follows what the core has just loaded. */
    private const val SETTLE_MS = 250L
    private const val HOLD_LIMIT_MS = 10_000L

    private class Shown(val name: String, val input: JsonElement, val value: JsonElement, val closedAt: Long? = null)

    @Serializable
    private class Saved(val name: String, val input: JsonElement, val value: JsonElement)

    /** @param language of the texts in the values */
    @Serializable
    private class SavedPage(val language: String, val slices: List<Saved>)

    private val shown = LinkedHashMap<String, Shown>()
    private val incognitoPages = HashSet<String>()
    @Volatile private var last = CompletableDeferred<Map<String, JsonElement>>()
    private var file: AtomicFile? = null
    /** One after the other, as the last page that was saved is the one that has to stay. */
    private val fileAccess = Dispatchers.IO.limitedParallelism(1)
    private lateinit var language: () -> String

    /** Reads in the background what [save] wrote, unless the app is locked and must not show anything. */
    fun restore(context: Context, isLocked: Boolean, language: () -> String = { Translations.catalog.id }) {
        this.language = language
        val saved = AtomicFile(File(context.noBackupFilesDir, "native-ui-page.json")).also { file = it }
        Core.scope.launch(fileAccess) {
            if (isLocked) saved.delete()
            val values = try {
                val page = Core.json.decodeFromString<SavedPage>(saved.readFully().decodeToString())
                // Android can end the app after the language changed, without telling it to save the page again.
                if (page.language != language()) emptyMap()
                else page.slices.associate { keyOf(it.name, it.input) to it.value }
            } catch (missing: IOException) {
                emptyMap()
            } catch (error: IllegalArgumentException) {
                Log.w(TAG, "The last page is unreadable", error)
                emptyMap()
            }
            last.complete(values)
        }
    }

    /** Called when the app leaves the screen. */
    fun save(isLocked: Boolean) {
        // A page that never got its values would replace what the next start can show with nothing.
        if (!Core.isLibraryLoaded) return
        val target = file ?: return
        if (isLocked) {
            Core.scope.launch(fileAccess) { last = CompletableDeferred(emptyMap()) }
            return
        }
        val now = SystemClock.elapsedRealtime()
        val kept = synchronized(this) { shown.values.filter { it.closedAt == null || now - it.closedAt < LEAVING_MS } }
        Core.scope.launch(fileAccess) {
            val saved = kept.mapNotNull(::shortened)
            // The process can outlive the closed app, and its next start shows this page as well.
            last = CompletableDeferred(saved.associate { keyOf(it.name, it.input) to it.value })
            val text = Core.json.encodeToString(SavedPage(language(), saved))
            if (text.length > MAX_LENGTH) return@launch target.delete()
            var stream: FileOutputStream? = null
            try {
                stream = target.startWrite()
                stream.write(text.encodeToByteArray())
                target.finishWrite(stream)
            } catch (error: IOException) {
                Log.w(TAG, "The page is not saved", error)
                target.failWrite(stream)
            }
        }
    }

    /** Like [Core.sliceRaw], for what a page shows. */
    @OptIn(ExperimentalCoroutinesApi::class)
    fun slice(name: String, input: JsonElement): Flow<JsonElement> = flow {
        val key = keyOf(name, input)
        val before = if (Core.isLibraryLoaded) null else last.await()[key]
        if (before != null) emit(before)
        // Until its library is there, the core would only show the page loading again.
        var holdsUntil = if (before == null) 0 else SystemClock.elapsedRealtime() + HOLD_LIMIT_MS
        val values = if (before == null) Core.sliceRaw(name, input) else Core.sliceRaw(name, input).transformLatest { value ->
            withTimeoutOrNull(holdsUntil - SystemClock.elapsedRealtime()) {
                Core.awaitLibrary()
                delay(SETTLE_MS)
                if (value.isLoading) awaitCancellation()
            }
            holdsUntil = 0
            emit(value)
        }
        val isPrivate = isPrivate(input)
        try {
            values.collect { value ->
                if (!isPrivate) synchronized(this@LastPage) { shown[key] = Shown(name, input, value) }
                emit(value)
            }
        } finally {
            if (!isPrivate) close(key)
        }
    }

    private fun close(key: String) = synchronized(this) {
        val now = SystemClock.elapsedRealtime()
        shown.values.removeAll { it.closedAt != null && now - it.closedAt > LEAVING_MS }
        shown[key]?.let { shown[key] = Shown(it.name, it.input, it.value, closedAt = now) }
    }

    private fun keyOf(name: String, input: JsonElement) = "$name $input"

    /**
     * What incognito tabs show leaves nothing behind. The names of their lists start with the page's. Those of watch
     * pages start with their session, which does not say whose it is, and names another page after the next start.
     */
    private fun isPrivate(input: JsonElement): Boolean {
        if (input !is JsonObject) return false
        val page = input.text("page")
        val list = input.text("list")
        if ("sessionId" in input || list?.startsWith("watch-") == true) return true
        return synchronized(this) {
            if (page != null && (input["incognito"] as? JsonPrimitive)?.booleanOrNull == true) incognitoPages += page
            incognitoPages.any { it == page || list?.startsWith(it) == true }
        }
    }

    private fun JsonObject.text(name: String) = (this[name] as? JsonPrimitive)?.contentOrNull

    private val JsonElement.isLoading: Boolean
        get() = this is JsonObject && (this["loading"] as? JsonPrimitive)?.booleanOrNull == true &&
            ((this["list"] as? JsonObject)?.get("count") as? JsonPrimitive)?.intOrNull.let { it == null || it == 0 }

    private fun shortened(entry: Shown): Saved? {
        val value = entry.value
        if (value !is JsonObject || value.isLoading) return null
        // The next start begins at the top of the page.
        if ((value["offset"] as? JsonPrimitive)?.intOrNull.let { it != null && it > 0 }) return null
        val items = value["items"] as? JsonArray ?: return Saved(entry.name, entry.input, value)
        return Saved(entry.name, entry.input, JsonObject(value + ("items" to JsonArray(items.take(KEPT_ITEMS)))))
    }
}
