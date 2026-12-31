package org.opentubex.app.shell

import android.content.Intent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.opentubex.app.core.FakeCore
import org.opentubex.app.core.until
import org.opentubex.app.player.WatchHandle
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.engine.session.PlaybackService
import org.opentubex.app.shell.tabs.TabStore
import org.opentubex.app.shell.tabs.TabsRule

class IncomingIntentsTest {
    @get:Rule
    val tabs = TabsRule()

    private class SentIntent(private val name: String, private val extras: Map<String, String> = emptyMap()) : Intent() {
        override fun getAction() = name
        override fun getStringExtra(key: String?) = extras[key]
    }

    @After
    fun stop() {
        WatchSessions.current = null
    }

    @Test
    fun theMediaNotificationShowsThePageThatPlaysAndNothingElse() = runBlocking {
        tabs.start()
        val core = FakeCore().apply { connect() }
        until { core.calls("shell.setTabs").firstOrNull() }
        withContext(tabs.main) {
            val normal = TabStore.active!!
            val private = TabStore.create("/watch/abcdefghijk", incognito = true)!!
            TabStore.activate(normal.id)

            // Nothing plays, so whoever sent this gets nothing.
            val sent = SentIntent(PlaybackService.ACTION_SHOW_PLAYER, mapOf("org.opentubex.app.player.ROUTE" to "/external-media?url=http%3A%2F%2F192.168.1.1%2F"))
            IncomingIntents.receive(sent)
            assertEquals(normal.id, TabStore.active!!.id)

            WatchSessions.current = WatchHandle(private, "watch", CoroutineScope(tabs.main))
            IncomingIntents.receive(sent)
            assertEquals(private, TabStore.active!!.id)
            assertEquals(listOf(normal.history, listOf("/watch/abcdefghijk")), TabStore.session!!.tabs.let { (first, second) -> listOf(first.history, second.history.map { it.route }) })
        }
    }
}
