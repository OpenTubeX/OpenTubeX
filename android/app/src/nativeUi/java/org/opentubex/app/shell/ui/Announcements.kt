package org.opentubex.app.shell.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

/** Tells TalkBack what a change did that only shows, such as where a moved pin is now. Main thread only. */
object Announcements {
    internal var text: String by mutableStateOf("")
        private set

    fun say(message: String) {
        // Said again, although it is the same.
        text = if (message == text) "$message\u00A0" else message
    }
}

@Composable
internal fun AnnouncementRegion() = Box(
    Modifier.size(1.dp).semantics {
        liveRegion = LiveRegionMode.Polite
        contentDescription = Announcements.text
    },
)
