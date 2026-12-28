package org.opentubex.app.core

import android.content.ContextWrapper
import java.io.File
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class LastPageTest {
    @get:Rule
    val folder = TemporaryFolder()

    @After
    fun disconnect() {
        Core.generation.value = 0
        Core.disconnect()
    }

    @Test
    fun whatIncognitoTabsShowIsNotSaved() = runBlocking {
        LastPage.restore(object : ContextWrapper(null) {
            override fun getNoBackupFilesDir() = folder.root
        }, isLocked = false, language = { "en-US" })
        FakeCore { method, input ->
            if (method == "slice.open") CoreTransport.onMessage("""{"event":"slice","data":{"id":${input["id"]},"value":{"items":[]}}}""")
            input
        }.connect()
        Core.generation.value = 1
        Core.library.value = true
        suspend fun show(name: String, input: String): JsonElement = LastPage.slice(name, Core.json.parseToJsonElement(input)).first()
        show("channel.page", """{"page":"normal"}""")
        show("list.items", """{"list":"normal/videos"}""")
        show("channel.page", """{"page":"private","incognito":true}""")
        show("list.items", """{"list":"private/videos"}""")
        // Lists of videos do not say whether their tab is incognito, and are named anew in each process.
        show("list.items", """{"list":"watch-1/upNext"}""")
        show("watchPlaylist.state", """{"sessionId":"watch-1"}""")
        LastPage.save(isLocked = false)
        val file = File(folder.root, "native-ui-page.json")
        val saved = until { file.takeIf(File::exists)?.readText()?.ifEmpty { null } }
        val inputs = Core.json.parseToJsonElement(saved).jsonObject.getValue("slices").jsonArray.map { it.jsonObject.getValue("input").toString() }
        assertEquals(listOf("""{"page":"normal"}""", """{"list":"normal/videos"}"""), inputs)
    }
}
