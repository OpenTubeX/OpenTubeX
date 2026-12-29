package org.opentubex.app

import android.app.Activity
import android.net.Uri
import android.util.Base64
import android.util.Log
import android.webkit.WebView
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleCallback
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core

/**
 * Answers the core's requests in place of the internet, which no test reaches. A request without an answer fails like
 * one that a server refuses, so pages show an error at once instead of trying again.
 */
internal class TestNetwork : ActivityLifecycleCallback {
    @Serializable
    class Request(val method: String, val url: String, val headers: Map<String, String> = emptyMap(), val body: String? = null)

    class Answer(val body: ByteArray, val contentType: String = "application/json", val status: Int = 200) {
        constructor(body: String, contentType: String = "application/json", status: Int = 200) : this(body.encodeToByteArray(), contentType, status)
    }

    /** What the page posts: a request, or a line of its console. */
    @Serializable
    private class Message(val id: Int = 0, val request: Request? = null, val console: String? = null)

    @Serializable
    private class Reply(val id: Int, val status: Int = 0, val contentType: String = "", val body: String = "", val failure: String? = null)

    private val answers = CopyOnWriteArrayList<(Request) -> Answer?>()
    /** One thread for each, as an answer may wait. */
    private val threads = Executors.newCachedThreadPool()
    private var page: WebView? = null
    @Volatile private var isOffline = false

    /** JavaScript functions that answer native plugins in place of them, such as `YtDlp.extract`. Set them before the app starts. */
    val plugins = mutableMapOf<String, String>()
    /** Every request to another host so far, also those without an answer. */
    val requests = CopyOnWriteArrayList<Request>()
    /** What the core's page logged. */
    val console = CopyOnWriteArrayList<String>()

    /**
     * Answers requests from now on. Null leaves a request to the answers before this one. Runs on a thread of its own, so
     * it can wait, for example until the test has left the page that asked.
     */
    fun answer(handler: (Request) -> Answer?) = answers.add(0, handler)

    /** Answers every request whose address contains [part]. */
    fun answer(part: String, body: String, contentType: String = "application/json", status: Int = 200) =
        answer { request -> if (part in request.url) Answer(body, contentType, status) else null }

    /** Takes the connection from the whole device, as its airplane mode does. */
    fun goOffline() {
        isOffline = true
        setAirplaneMode(true)
    }

    fun goOnline() {
        if (!isOffline) return
        setAirplaneMode(false)
        isOffline = false
    }

    private fun setAirplaneMode(isOn: Boolean) {
        FailureDiagnostics.shell("cmd connectivity airplane-mode ${if (isOn) "enable" else "disable"}")
    }

    fun start() {
        // The app sends everything through its proxy, also what the player, images and yt-dlp load.
        // This is its policy for settings that cannot be read. Servers on 127.0.0.1 stay reachable for all but the core.
        relay().configure(ProxyConfiguration(true, "invalid", "", 0, "", ""))
        InstrumentationRegistry.getInstrumentation().runOnMainSync { ActivityLifecycleMonitorRegistry.getInstance().addLifecycleCallback(this) }
    }

    fun stop() {
        goOnline()
        InstrumentationRegistry.getInstrumentation().runOnMainSync { ActivityLifecycleMonitorRegistry.getInstance().removeLifecycleCallback(this) }
        threads.shutdownNow()
    }

    /** Sends everything but the core's requests to a proxy on this device, see [TestServer]. */
    fun useProxy(port: Int) = relay().configure(ProxyConfiguration(true, "http", "127.0.0.1", port, "", ""))

    private fun relay() = AndroidProxy::class.java.getDeclaredField("relay").apply { isAccessible = true }.get(null) as AndroidProxyRelay

    /** Starts the core a moment before the app does, as its page must not load before this can answer it. */
    override fun onActivityLifecycleChanged(activity: Activity, stage: Stage) {
        if (stage != Stage.CREATED || activity !is MainActivity) return
        val view = AppBridge.of(activity).webView
        if (view === page) return
        page = view
        WebViewCompat.addWebMessageListener(view, "testNetwork", setOf(ORIGIN)) { _, message, _, isMainFrame, replies -> if (isMainFrame) onMessage(message, replies) }
        WebViewCompat.addDocumentStartJavaScript(view, "window.testPlugins = {${plugins.entries.joinToString { "'${it.key}': ${it.value}" }}}", setOf(ORIGIN))
        WebViewCompat.addDocumentStartJavaScript(view, SCRIPT, setOf(ORIGIN))
    }

    private fun onMessage(message: WebMessageCompat, replies: JavaScriptReplyProxy) {
        val posted = Core.json.decodeFromString<Message>(message.data!!)
        posted.console?.let {
            console += it
            Log.i("TestNetwork", it)
        }
        val request = posted.request ?: return
        requests += request
        // A core that is still ending gets no answer after the test.
        if (threads.isShutdown) return
        threads.execute {
            val reply = try {
                reply(posted.id, request)
            } catch (_: InterruptedException) {
                // The end of the test interrupts answers that still wait.
                return@execute
            }
            if (reply.failure != null) Log.i("TestNetwork", "${request.method} ${request.url}: ${reply.failure}")
            InstrumentationRegistry.getInstrumentation().runOnMainSync { replies.postMessage(Core.json.encodeToString(reply)) }
        }
    }

    private fun reply(id: Int, request: Request): Reply {
        if (isOffline) return Reply(id, failure = "offline")
        val answer = answers.firstNotNullOfOrNull { it(request) }
            // The check whether the device has internet, which nobody needs to answer.
            ?: if (Uri.parse(request.url).path == "/generate_204") Answer("", status = 204) else return Reply(id, failure = "refused")
        return Reply(id, answer.status, answer.contentType, Base64.encodeToString(answer.body, Base64.NO_WRAP))
    }

    private companion object {
        const val ORIGIN = "https://localhost"

        /** Requests of the shared code use fetch, or one of two plugins where the page may not read the answer. */
        val SCRIPT = """
            (() => {
                const port = window.testNetwork;
                if (!port) return;
                const waiting = new Map();
                let lastId = 0;
                port.onmessage = ({ data }) => {
                    const { id, ...reply } = JSON.parse(data);
                    waiting.get(id)?.(reply);
                    waiting.delete(id);
                };
                const ask = async (method, url, headers, body) => {
                    const id = ++lastId;
                    const reply = await new Promise(resolve => {
                        waiting.set(id, resolve);
                        port.postMessage(JSON.stringify({ id, request: { method, url, headers, body } }));
                    });
                    if (reply.failure === 'refused') throw new Error('The test has no answer');
                    return reply;
                };
                const bytes = body => Uint8Array.from(atob(body ?? ''), character => character.charCodeAt(0));

                const { fetch } = window;
                window.fetch = async (input, init) => {
                    const request = new Request(input, init);
                    const { protocol, origin } = new URL(request.url);
                    if (!protocol.startsWith('http') || origin === location.origin) return fetch(input, init);
                    const aborted = new Promise((_, reject) => {
                        const abort = () => reject(request.signal.reason);
                        if (request.signal.aborted) abort();
                        request.signal.addEventListener('abort', abort);
                    });
                    const reply = await Promise.race([aborted, ask(request.method, request.url, Object.fromEntries(request.headers), await request.clone().text())]);
                    if (reply.failure === 'offline') throw new TypeError('Failed to fetch');
                    const isEmpty = [204, 205, 304].includes(reply.status);
                    const response = new Response(isEmpty ? null : bytes(reply.body), { status: reply.status, headers: { 'content-type': reply.contentType ?? '' } });
                    return Object.defineProperty(response, 'url', { value: request.url });
                };

                const { nativePromise } = window.Capacitor;
                window.Capacitor.nativePromise = async function (plugin, method, options) {
                    const answer = window.testPlugins[`${'$'}{plugin}.${'$'}{method}`];
                    if (answer) return answer(options);
                    if (method !== 'request' || !['AndroidHttp', 'CapacitorHttp'].includes(plugin)) return nativePromise.call(this, plugin, method, options);
                    const body = options.data === undefined ? undefined : typeof options.data === 'string' ? options.data : JSON.stringify(options.data);
                    const reply = await ask(options.method ?? 'GET', options.url, options.headers, body);
                    if (reply.failure === 'offline') throw Object.assign(new Error('Unable to resolve host'), { code: 'UnknownHostException' });
                    const isBinary = ['arraybuffer', 'blob'].includes(options.responseType);
                    return {
                        status: reply.status, headers: { 'content-type': reply.contentType ?? '' }, url: options.url,
                        data: isBinary ? reply.body ?? '' : new TextDecoder().decode(bytes(reply.body)),
                    };
                };

                const post = (...values) => port.postMessage(JSON.stringify({ console: values.map(value => value?.stack ?? (typeof value === 'object' ? JSON.stringify(value) : String(value))).join(' ').slice(0, 2000) }));
                for (const level of ['warn', 'error']) {
                    const log = console[level];
                    console[level] = (...values) => {
                        log.apply(console, values);
                        try { post(level, ...values); } catch { post(level, 'a value that has no text'); }
                    };
                }
                window.addEventListener('error', event => post('error', event.error ?? event.message));
                window.addEventListener('unhandledrejection', event => post('unhandled', event.reason));
            })()
        """.trimIndent()
    }
}
