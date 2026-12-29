package org.opentubex.app

import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class HistoryImportTest {
    @get:Rule internal val app = NativeApp()

    @Test fun importedRecordIsInTheHistoryAfterARestart() {
        app.launch()
        app.library.addHistory(listOf(TestLibrary.Video("importedone", "Füße & \"quotes\" – 日本語", "Sample channel", seconds = 605)))
        app.restart()

        app.screen.click(label("History.History"))
        app.screen.waitFor("Füße & \"quotes\" – 日本語")
        app.screen.waitFor("10:05")
        assertEquals(listOf("302"), app.library.saved("history").map { it["watchProgress"].toString() })
    }
}
