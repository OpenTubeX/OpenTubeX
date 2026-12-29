package org.opentubex.app.player.engine.source

import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSpec
import java.io.InterruptedIOException

/** The part of a request that is in memory already, or on its way there. [openRest] asks the server for what is missing. */
@OptIn(UnstableApi::class)
internal class KnownBytes(private val openRest: (DataSpec) -> Long) {
    private var range: MediaPrefixes.Range? = null
    private lateinit var request: DataSpec
    private var position = 0L
    private val end get() = request.position + request.length

    /** The address of what is read from memory, null while the server delivers. */
    val uri: Uri? get() = if (range == null) null else request.uri

    /** Returns the length of the answer, or null without a [range]. */
    fun open(dataSpec: DataSpec, range: MediaPrefixes.Range?): Long? {
        this.range = range ?: return null
        request = dataSpec
        position = dataSpec.position
        return dataSpec.length
    }

    /** Returns null once the server delivers. */
    fun read(buffer: ByteArray, offset: Int, length: Int): Int? {
        val range = range ?: return null
        if (length == 0) return 0
        if (position >= end) return C.RESULT_END_OF_INPUT
        val count = try {
            range.read(position, buffer, offset, minOf(length.toLong(), end - position).toInt())
        } catch (error: InterruptedException) {
            Thread.currentThread().interrupt()
            throw InterruptedIOException()
        }
        if (count > 0) {
            position += count
            return count
        }
        this.range = null
        openRest(request.subrange(position - request.position, end - position))
        return null
    }

    fun close() {
        range = null
    }
}
