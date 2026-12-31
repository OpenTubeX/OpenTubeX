package org.opentubex.app.shell.tabs

import android.content.ContextWrapper
import androidx.compose.runtime.snapshots.ObserverHandle
import androidx.compose.runtime.snapshots.Snapshot
import java.io.File
import java.util.concurrent.Executors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.job
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withContext
import org.junit.rules.TemporaryFolder
import org.opentubex.app.core.Core
import org.opentubex.app.core.Settings

/** Runs [TabStore] with a main thread and a folder of its own. */
@OptIn(ExperimentalCoroutinesApi::class)
class TabsRule : TemporaryFolder() {
    val main = Executors.newSingleThreadExecutor { Thread(it, "main").apply { isDaemon = true } }.asCoroutineDispatcher()
    val file get() = File(root, "native-ui-tabs.json")
    private lateinit var writes: ObserverHandle

    override fun before() {
        super.before()
        Dispatchers.setMain(main)
        // Android's main thread tells readers of the state about changes by itself.
        writes = Snapshot.registerGlobalWriteObserver { main.executor.execute(Snapshot::sendApplyNotifications) }
    }

    override fun after() {
        stop()
        writes.dispose()
        Dispatchers.resetMain()
        super.after()
    }

    suspend fun start() = withContext(main) {
        TabStore.start(object : ContextWrapper(null) {
            override fun getNoBackupFilesDir() = root
        })
    }

    /** The process ends. */
    fun stop() {
        runBlocking { TabStore.scope.coroutineContext.job.children.toList().forEach { it.cancelAndJoin() } }
        Settings.values.clear()
        Core.disconnect()
    }
}
