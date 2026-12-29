package org.opentubex.app.core

import android.util.Log
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.buffer
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.encodeToJsonElement

/** The shared core as the interface uses it: typed calls, and live slices of its store. */
object Core {
    private const val TAG = "OpenTubeXCore"
    private const val RETRY_MS = 500L
    private const val MAX_RETRY_MS = 30_000L

    sealed interface State {
        data object Starting : State
        data object Ready : State
        /** The library could not be read. Nothing may be shown as empty then. */
        data class Failed(val message: String) : State
    }

    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    val json get() = CoreTransport.json

    internal val mutableState = MutableStateFlow<State>(State.Starting)
    val state: StateFlow<State> = mutableState.asStateFlow()

    internal val library = MutableStateFlow(false)
    /** Whether history, playlists and subscriptions have been read completely. */
    internal val isLibraryLoaded: Boolean get() = library.value

    /** The number of the core's page once it can be read, else 0. A new one replaces a page that Android ended to free memory. */
    internal val generation = MutableStateFlow(0)
    /** The profile that the core shows, for the page that replaces this one. Null for the default one. */
    @Volatile private var activeProfile: String? = null
    private val nextSlice = AtomicLong(1)
    /** The last page that ended. What still loads for it says nothing about the next one. */
    private var ended = 0

    /** Starts serving the interface. Called once per process. */
    internal fun initialize() {
        scope.launch {
            CoreTransport.events.collect { event ->
                when (event.name) {
                    "settingsChanged" -> {
                        Settings.replace(json.decodeFromJsonElement(event.data))
                        if ("useAITranslationCompletions" in event.data as JsonObject) Translations.load(Translations.catalog.locale, Settings.values)
                    }
                    "localeChanged" -> Translations.load(json.decodeFromJsonElement(event.data), Settings.values)
                }
            }
        }
        scope.launch { slice<String>("profiles.active").collect { activeProfile = it } }
        scope.launch { run() }
    }

    internal fun fail(message: String) {
        mutableState.value = State.Failed(message)
    }

    /** The page ended. Calls wait until the next one has loaded the library. */
    internal fun disconnect() {
        synchronized(this) {
            ended = CoreTransport.connections.value
            mutableState.value = State.Starting
            generation.value = 0
            library.value = false
        }
        CoreTransport.disconnect()
    }

    /** Runs [change] unless the page of this [connection] has ended, and returns whether it did. */
    private inline fun ifConnected(connection: Int, change: () -> Unit): Boolean = synchronized(this) {
        if (connection <= ended) return false
        change()
        true
    }

    /** The user closed the app, which starts with the default profile the next time. */
    internal fun forgetProfile() {
        activeProfile = null
    }

    /** Loads the library once a page is connected, again after each restart. */
    private suspend fun run() {
        CoreTransport.connections.collectLatest { connection ->
            if (connection == 0) return@collectLatest
            // Not after a page that ended at once, which can have been the last try.
            if (!ifConnected(connection) { mutableState.value = State.Starting }) return@collectLatest
            val since = System.nanoTime()
            fun report(what: String) = Log.i(TAG, "$what after ${(System.nanoTime() - since) / 1_000_000} ms")
            try {
                val start = json.decodeFromJsonElement<StartResult>(CoreTransport.call("start", json.encodeToJsonElement(StartInput(activeProfile))))
                Settings.replace(start.settings)
                Translations.load(start.locale, start.settings)
                val isReady = ifConnected(connection) {
                    generation.value = connection
                    mutableState.value = State.Ready
                }
                if (!isReady) return@collectLatest
                report("Ready")
                CoreTransport.call("loadLibrary")
                val isLoaded = ifConnected(connection) {
                    library.value = true
                    // It can take longer than [CoreHost] waits for it.
                    mutableState.value = State.Ready
                }
                if (isLoaded) report("The library loaded")
            } catch (error: CoreException) {
                // The next page loads it instead.
                if (!error.isRestart) ifConnected(connection) { fail(error.message.orEmpty()) }
            }
        }
    }

    suspend fun awaitReady() {
        state.first { it is State.Ready }
    }

    internal suspend fun awaitLibrary() {
        library.first { it }
    }

    suspend fun callRaw(method: String, input: JsonElement = JsonObject(emptyMap())): JsonElement {
        awaitReady()
        return CoreTransport.call(method, input)
    }

    /** Throws [CoreException] with a message that can be shown. */
    suspend inline fun <reified Result> call(method: String): Result = json.decodeFromJsonElement(callRaw(method))

    suspend inline fun <reified Input, reified Result> call(method: String, input: Input): Result =
        json.decodeFromJsonElement(callRaw(method, json.encodeToJsonElement(input)))

    /**
     * Runs something the user started to its end, even when its screen closes
     * meanwhile. A core that is ready gets these calls in the order they were made.
     */
    inline fun <reified Input> launch(method: String, input: Input, crossinline onError: (CoreException) -> Unit = {}) {
        val encoded = json.encodeToJsonElement(input)
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            try {
                callRaw(method, encoded)
            } catch (error: CoreException) {
                onError(error)
            }
        }
    }

    /**
     * Emits the value of a slice now and after each change, and goes on with
     * the next page after a restart. A failure would take down what shows the
     * slice, so one that cannot open is opened again after a while instead.
     */
    fun sliceRaw(name: String, input: JsonElement = JsonObject(emptyMap())): Flow<JsonElement> = channelFlow {
        val slice = SliceOpen("s${nextSlice.getAndIncrement()}", name, input)
        // The first value can arrive at once.
        CoreTransport.slices[slice.id] = { trySend(it) }
        try {
            generation.filter { it > 0 }.collectLatest { open(slice) }
        } finally {
            CoreTransport.slices -= slice.id
            // Not from another coroutine, whose message could overtake the one that opens the slice.
            CoreTransport.post("slice.close", json.encodeToJsonElement(SliceClose(slice.id)))
        }
    }.conflate()

    private suspend fun open(slice: SliceOpen) {
        val input = json.encodeToJsonElement(slice)
        var waitMs = RETRY_MS
        while (true) {
            try {
                CoreTransport.call("slice.open", input)
                return
            } catch (error: CoreException) {
                // The next page opens it.
                if (error.isRestart) return
                Log.w(TAG, "${slice.name} failed: ${error.message}")
            }
            delay(waitMs)
            waitMs = minOf(waitMs * 2, MAX_RETRY_MS)
        }
    }

    /** Emits the slice's value now and after each change, decoded off the main thread. */
    inline fun <reified Value> slice(name: String): Flow<Value> = decode(sliceRaw(name))

    inline fun <reified Input, reified Value> slice(name: String, input: Input): Flow<Value> =
        decode(sliceRaw(name, json.encodeToJsonElement(input)))

    /** Leaves out values that cannot be read, such as one that [LastPage] saved before an update changed its shape. */
    inline fun <reified Value> decode(values: Flow<JsonElement>): Flow<Value> = kotlinx.coroutines.flow.flow {
        values.collect {
            val value = try {
                json.decodeFromJsonElement<Value>(it)
            } catch (error: IllegalArgumentException) {
                return@collect reportUnreadable(error)
            }
            emit(value)
        }
    }.catch { reportUnreadable(it) }.flowOn(Dispatchers.Default).buffer(kotlinx.coroutines.channels.Channel.CONFLATED)

    @PublishedApi
    internal fun reportUnreadable(error: Throwable) {
        Log.e(TAG, "A slice cannot be read", error)
    }
}

@Serializable
private class StartInput(val profile: String?)

@Serializable
internal class StartResult(val locale: String = "en-US", val settings: Map<String, JsonElement> = emptyMap())

@Serializable
private class SliceOpen(val id: String, val name: String, val input: JsonElement)

@Serializable
private class SliceClose(val id: String)
