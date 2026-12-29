package org.opentubex.app.core

import android.util.Log
import java.io.File
import java.io.IOException

/** Replaces a file that only makes the next start faster, so that a device without space left goes on without it. */
internal fun File.replaceStartText(text: String) {
    val next = File("$path.tmp")
    try {
        next.writeText(text)
        next.renameTo(this)
    } catch (error: IOException) {
        Log.w("StartFile", "$name is not saved", error)
        next.delete()
    }
}
