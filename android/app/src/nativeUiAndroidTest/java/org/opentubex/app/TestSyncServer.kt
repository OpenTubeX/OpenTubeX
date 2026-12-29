package org.opentubex.app

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.security.SecureRandom
import java.util.Base64
import java.util.concurrent.CopyOnWriteArrayList
import java.util.zip.GZIPInputStream
import java.util.zip.GZIPOutputStream
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.add
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import org.opentubex.app.core.Core
import org.opentubex.app.shell.SettingsTarget
import org.opentubex.app.shell.SettingsWindow

/**
 * A sync server with one account, whose other devices are what the test does with its [documents]. It stores what the
 * app encrypted, see src/renderer/helpers/sync-server-privacy-crypto.js.
 */
internal class TestSyncServer(private val app: NativeApp) {
    class Device(val login: String, val deviceId: String, val info: String?)
    private class Stored(val revision: Int, val payload: String)

    private val collections = LinkedHashMap<String, Stored>()
    /** How often anything changed. Guarded by [collections], which also wakes who waits for the next change. */
    private var changes = 1
    /** Of the first device that made a key from the passphrase, which all others use as well. */
    private var salt = ByteArray(16) { 2 }
    private var key: ByteArray? = null
    /** The collections that the app sent, in this order. */
    val uploads = CopyOnWriteArrayList<String>()
    /** Videos sent to other devices, decrypted. */
    val sentEvents = CopyOnWriteArrayList<JsonObject>()
    /** What this phone asked other devices for, to get their account. */
    val pairings = CopyOnWriteArrayList<JsonObject>()
    private val waitingEvents = CopyOnWriteArrayList<JsonObject>()
    val devices = CopyOnWriteArrayList<Device>()
    /** The ID of this phone, once it signed in. */
    @Volatile var phoneId: String? = null
        private set

    init {
        app.network.answer { request -> if (request.url.startsWith(URL)) answer(request) else null }
    }

    /** What a collection holds, decrypted, or null before anything of it was synced. */
    fun document(collection: String): JsonElement? = synchronized(collections) { collections[collection] }?.let { decrypt(it.payload, "collection:$collection") }

    /** Another device replaces a collection. */
    fun put(collection: String, data: JsonElement) = synchronized(collections) {
        collections[collection] = Stored((collections[collection]?.revision ?: 0) + 1, encrypt(data, "collection:$collection"))
        tellChange()
    }

    /** Another device adds a copy of the first entry of a collection to it, in which it replaces some texts. */
    fun addCopy(collection: String, vararg replaced: Pair<String, String>) {
        val entries = document(collection) as JsonArray
        val copy = replaced.fold(entries.first().toString()) { text, (old, new) ->
            check(old in text) { "$text has no $old" }
            text.replace(old, new)
        }
        put(collection, JsonArray(entries + Core.json.parseToJsonElement(copy)))
    }

    private fun tellChange() {
        changes++
        (collections as Object).notifyAll()
    }

    /** Holds the request until something changes, as the server does. */
    private fun awaitChange(since: String): TestNetwork.Answer = synchronized(collections) {
        try {
            while (since == "$changes") (collections as Object).wait()
            TestNetwork.Answer("""{"cursor":"$changes"}""")
        } catch (_: InterruptedException) {
            // The test is over.
            TestNetwork.Answer("", status = 503)
        }
    }

    /** Another device sends a video to this phone. */
    fun send(event: JsonObject) {
        val id = "event-${waitingEvents.size + 1}"
        waitingEvents += buildJsonObject {
            put("id", id)
            put("recipient", phoneId!!)
            put("payload", encrypt(event, "event"))
            put("created_at", System.currentTimeMillis())
            put("expires_at", System.currentTimeMillis() + DAY_MS)
        }
        synchronized(collections) { tellChange() }
    }

    /** Opens the settings for sync with this server, before this phone has an account there. */
    fun openSettings() {
        app.set("syncServerEnabled", true)
        app.core { callRaw("settings.saveSyncServer", buildJsonObject { put("url", URL) }) }
        onMain { SettingsWindow.open(SettingsTarget(section = "sync")) }
        app.screen.scrollTo(label("Settings.Sync Settings.Username"))
    }

    fun signIn() {
        openSettings()
        app.screen.type(label("Settings.Sync Settings.Username"), USERNAME)
        // The keyboard covers the fields below.
        app.screen.waitFor("The keyboard") { it.isKey }
        app.screen.scrollTo(label("Settings.Password Dialog.Password"))
        app.screen.type(label("Settings.Password Dialog.Password"), PASSWORD)
        app.screen.scrollTo(label("Settings.Sync Settings.Privacy Passphrase"))
        app.screen.type(label("Settings.Sync Settings.Privacy Passphrase"), PASSPHRASE)
        val pair = label("Settings.Sync Settings.Pair With Existing Device")
        app.screen.scrollTo(pair)
        app.screen.click(label("Settings.Sync Settings.Log In")) { it.bounds.top > app.screen.waitFor(pair).bounds.top }
        app.awaitMessage(label("Settings.Sync Settings.Sync completed"), timeoutMs = 90_000)
        app.dismissToasts()
    }

    private fun answer(request: TestNetwork.Request): TestNetwork.Answer {
        val path = request.url.removePrefix(URL).substringBefore('?')
        val body = request.body?.takeIf(String::isNotEmpty)?.let { Core.json.parseToJsonElement(it).jsonObject }
        fun json(status: Int = 200, build: JsonObjectBuilder.() -> Unit = {}) = TestNetwork.Answer(buildJsonObject(build).toString(), status = status)
        val segments = path.split('/').drop(2)
        return when {
            path == "/health" -> json { putJsonObject("capabilities") { for (name in listOf("encrypted_sync", "live_sync", "account_sessions", "key_pairing", "watch_stats")) put(name, 1) } }
            path == "/v1/account/login" -> {
                if (body!!.text("name") != USERNAME || body.text("password") != PASSWORD) return json(401)
                phoneId = body.text("device_id")
                devices.removeAll { it.login == PHONE_LOGIN }
                devices += Device(PHONE_LOGIN, phoneId!!, null)
                json { put("jwt", TOKEN) }
            }
            path == "/v1/pairing" -> {
                pairings += body!!
                pairing(body)
            }
            path.startsWith("/v1/pairing/") -> if (request.method == "DELETE") TestNetwork.Answer("", status = 204) else pairing(pairings.last { it.text("id") == segments.last() })
            request.headers.entries.none { it.key.equals("Authorization", ignoreCase = true) && it.value == TOKEN } -> json(401)
            path == "/v1/account/sessions" -> json {
                put("password_login", true)
                putJsonArray("sessions") {
                    for (device in devices) addJsonObject {
                        put("id", device.login)
                        put("device_id", device.deviceId)
                        put("current", device.login == PHONE_LOGIN)
                        for (time in listOf("created_at", "last_active_at")) put(time, System.currentTimeMillis())
                        put("expires_at", System.currentTimeMillis() + DAY_MS)
                        device.info?.let { put("encrypted_device_info", it) }
                    }
                }
            }
            path.startsWith("/v1/account/sessions/") -> {
                val login = segments.last().let { if (it == "current") PHONE_LOGIN else it }
                val device = devices.find { it.login == login } ?: return json(404)
                devices -= device
                if (request.method != "DELETE") devices += Device(device.login, device.deviceId, body!!.text("encrypted_device_info"))
                TestNetwork.Answer("", status = 204)
            }
            path == "/v1/encrypted_sync" -> json {
                putJsonArray("collections") { synchronized(collections) { for ((name, stored) in collections) addJsonObject { put("collection", name); put("revision", stored.revision) } } }
                put("legacy_data", false)
            }
            path == "/v1/encrypted_sync/changes" -> awaitChange(request.url.substringAfter("since=", ""))
            path == "/v1/encrypted_sync/events" && request.method == "POST" -> {
                sentEvents += decrypt(body!!.text("payload"), "event").jsonObject
                json { put("id", "sent-${sentEvents.size}") }
            }
            path == "/v1/encrypted_sync/events" -> TestNetwork.Answer(JsonArray(waitingEvents).toString())
            path.startsWith("/v1/encrypted_sync/events/") -> {
                waitingEvents.removeIf { it.text("id") == segments.last() }
                TestNetwork.Answer("", status = 204)
            }
            path.startsWith("/v1/encrypted_sync/") && segments.size == 2 -> synchronized(collections) {
                val name = segments[1]
                val revision = collections[name]?.revision ?: 0
                when (request.method) {
                    "PUT" -> {
                        if (body!!["revision"]!!.jsonPrimitive.content != "$revision") return json(409)
                        uploads += name
                        collections[name] = Stored(revision + 1, body.text("payload"))
                        tellChange()
                        json { put("revision", revision + 1) }
                    }
                    "DELETE" -> json(204).also { collections -= name }
                    else -> json {
                        put("revision", revision)
                        put("payload", collections[name]?.payload)
                    }
                }
            }
            else -> json(404)
        }
    }

    /** A request that no device answered yet. */
    private fun pairing(request: JsonObject) = TestNetwork.Answer(buildJsonObject {
        put("version", 1)
        for (name in listOf("id", "recipient_public_key", "recipient_device_id", "recipient_device_name")) put(name, request.getValue(name))
        for (name in listOf("account_id", "approving_device_id")) put(name, JsonNull)
        put("expires_at", System.currentTimeMillis() + 120_000)
        put("approved", false)
    }.toString())

    /** What the list of devices shows of one, see src/renderer/helpers/sync-server-sessions.js. */
    fun addDevice(login: String, deviceId: String, name: String) {
        // It has synced before, so this phone takes over its key.
        if (document("subscriptions") == null) put("subscriptions", JsonArray(emptyList()))
        val info = """{"version":1,"name":"$name","platform":"linux","architecture":"x64","release":""}""".encodeToByteArray()
        val padded = ByteBuffer.allocate(512 + 2).putShort(info.size.toShort()).put(info).array()
        val (iv, ciphertext) = seal(padded, "OpenTubeX account session info v1\u0000$deviceId")
        devices += Device(login, deviceId, buildJsonObject { put("version", 1); put("iv", iv); put("ciphertext", ciphertext) }.toString())
    }

    private fun encrypt(data: JsonElement, context: String): String {
        val compressed = ByteArrayOutputStream().also { bytes ->
            GZIPOutputStream(bytes).use { it.write(buildJsonObject { put("version", 2); put("data", data) }.toString().encodeToByteArray()) }
        }.toByteArray()
        val (iv, ciphertext) = seal(ByteBuffer.allocate(compressed.size + 4).putInt(compressed.size).put(compressed).array(), "$CONTEXT$context")
        return buildJsonObject {
            put("version", 2)
            putJsonObject("kdf") { put("name", "PBKDF2"); put("hash", "SHA-256"); put("iterations", ITERATIONS); put("salt", Base64.getEncoder().encodeToString(salt)) }
            putJsonObject("cipher") { put("name", "AES-GCM"); put("iv", iv) }
            putJsonObject("compression") { put("name", "gzip") }
            put("ciphertext", ciphertext)
        }.toString()
    }

    private fun decrypt(payload: String, context: String): JsonElement {
        val envelope = Core.json.parseToJsonElement(payload).jsonObject
        adoptSalt(Base64.getDecoder().decode(envelope["kdf"]!!.jsonObject.text("salt")))
        val iv = Base64.getDecoder().decode(envelope["cipher"]!!.jsonObject.text("iv"))
        val plain = cipher(Cipher.DECRYPT_MODE, iv, "$CONTEXT$context").doFinal(Base64.getDecoder().decode(envelope.text("ciphertext")))
        val json = GZIPInputStream(plain.inputStream(4, ByteBuffer.wrap(plain).getInt())).use { it.readBytes().decodeToString() }
        return Core.json.parseToJsonElement(json).jsonObject["data"]!!
    }

    private fun adoptSalt(used: ByteArray) {
        if (used.contentEquals(salt)) return
        salt = used
        key = null
    }

    /** Making it takes long on purpose. */
    private fun key() = key ?: SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
        .generateSecret(PBEKeySpec(PASSPHRASE.toCharArray(), salt, ITERATIONS, 256)).encoded.also { key = it }

    private fun seal(plain: ByteArray, context: String): Pair<String, String> {
        val iv = ByteArray(12).also(SecureRandom()::nextBytes)
        return Base64.getEncoder().run { encodeToString(iv) to encodeToString(cipher(Cipher.ENCRYPT_MODE, iv, context).doFinal(plain)) }
    }

    private fun cipher(mode: Int, iv: ByteArray, context: String) = Cipher.getInstance("AES/GCM/NoPadding").apply {
        init(mode, SecretKeySpec(key(), "AES"), GCMParameterSpec(128, iv))
        updateAAD(context.encodeToByteArray())
    }

    companion object {
        const val URL = "https://sync.example"
        const val USERNAME = "sampleuser"
        const val PASSWORD = "sample password"
        const val PASSPHRASE = "a passphrase for the test"
        private const val TOKEN = "sample-token"
        private const val PHONE_LOGIN = "phone-login"
        private const val CONTEXT = "OpenTubeX encrypted sync v2\n"
        private const val ITERATIONS = 600_000
        private const val DAY_MS = 86_400_000L

        fun JsonObject.text(name: String): String = getValue(name).jsonPrimitive.content
    }
}
