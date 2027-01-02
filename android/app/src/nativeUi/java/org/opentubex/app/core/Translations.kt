package org.opentubex.app.core

import android.content.Context
import android.icu.text.PluralRules
import android.icu.text.RelativeDateTimeFormatter
import android.icu.util.ULocale
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.io.FileNotFoundException
import java.text.NumberFormat
import java.util.Locale
import java.util.concurrent.FutureTask
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

/** The messages of static/locales, chosen and combined like src/renderer/i18n. */
object Translations {
    /** @param fallback has the messages that nobody translated, with the plural forms of its own language */
    class Catalog(val locale: String, hasCompletions: Boolean, private val messages: Map<String, String>, private val fallback: Catalog? = null) {
        val id = idOf(locale, hasCompletions)

        private val rules: PluralRules = PluralRules.forLocale(Locale.forLanguageTag(locale))

        private val categories = categoriesFrom(0)
        private val multipleCategories = categoriesFrom(2)

        /** The categories that whole numbers use from [minimum] on, in the order translations write their forms. */
        private fun categoriesFrom(minimum: Int): List<String> {
            val samples = (minimum..200) + (3..9).flatMap { exponent ->
                val power = Math.pow(10.0, exponent.toDouble()).toInt()
                listOf(power, power * 2, power * 3).filter { it > 0 }
            }
            val used = samples.mapTo(HashSet()) { rules.select(it.toDouble()) }
            return listOf("zero", "one", "two", "few", "many", "other").filter(used::contains)
        }

        fun raw(key: String): String? = messages[key] ?: fallback?.raw(key)

        fun plural(key: String, message: String, count: Long): String {
            if (fallback != null && key !in messages) return fallback.plural(key, message, count)
            val forms = message.split(" | ")
            if (forms.size == 1) return message
            val written = if (key in MULTIPLE_ONLY && forms.size == multipleCategories.size) multipleCategories else categories
            val index = if (forms.size == written.size) written.indexOf(rules.select(count.toDouble())) else -1
            if (index >= 0) return forms[index]
            // vue-i18n's own rule: "singular | plural" or "zero | singular | plural"
            return if (forms.size == 2) forms[if (count == 1L) 0 else 1] else forms[minOf(count, 2L).toInt().coerceAtMost(forms.lastIndex)]
        }
    }

    /** Messages for counts of two and more, whose translations may leave out other forms, as in src/renderer/i18n/plurals.js. */
    private val MULTIPLE_ONLY = setOf(
        "Close Multiple Tabs Confirmation.Message",
        "Close Multiple Tabs Confirmation.Close Tabs",
        "Load Multiple Tabs Confirmation.Message",
        "Load Multiple Tabs Confirmation.Load Tabs",
        "Unload Multiple Tabs Confirmation.Message",
        "Unload Multiple Tabs Confirmation.Unload Tabs",
        "Context Menu.Close Multiple Tabs",
        "Context Menu.Duplicate Multiple Tabs",
        "Twitch Chat.Notices.Subscription Months",
    )

    private const val ROOT = "native-core/static/locales"
    private const val PREFERENCES = "native-ui"
    private const val ENGLISH = "en-US"
    private val PLACEHOLDER = Regex("""\{(?:'([^']*)'|\s*([^{}']+?)\s*)\}""")
    private lateinit var application: Context

    private fun idOf(locale: String, hasCompletions: Boolean) = "$locale $hasCompletions"

    private var current by mutableStateOf(FutureTask { Catalog(ENGLISH, hasCompletions = true, emptyMap()) })

    /** Compose reads it, so changing the language redraws every text. */
    val catalog: Catalog
        get() {
            val task = current
            // Only runs here when nothing else has started to read the messages. Then this waits for them.
            task.run()
            return task.get()
        }

    /** Shows the language of the last run until the core has loaded. */
    fun restore(context: Context) {
        application = context.applicationContext
        val task = FutureTask {
            val saved = application.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
            read(saved.getString("locale", null) ?: ENGLISH, saved.getBoolean("aiTranslations", true))
        }
        current = task
        Thread(task, "opentubex-translations").start()
    }

    suspend fun load(locale: String, settings: Map<String, JsonElement>) = withContext(Dispatchers.IO) {
        val completions = (settings["useAITranslationCompletions"] as? JsonPrimitive)?.booleanOrNull != false
        // Each start of the core names the language, which mostly shows already.
        if (catalog.id == idOf(locale, completions)) return@withContext
        current = FutureTask { read(locale, completions) }.apply { run() }
        application.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).edit()
            .putString("locale", locale).putBoolean("aiTranslations", completions).apply()
    }

    private fun read(locale: String, completions: Boolean): Catalog {
        val choices = listOf(locale.substringBefore('-'), locale)
        // From the last to the first choice, so better ones replace the others. What people translated
        // comes first, also in the base language.
        val files = (if (completions) choices.map { "ai/$it" } else emptyList()) + choices
        val english = parse(ENGLISH) as JsonObject
        val messages = HashMap<String, String>(8192)
        for (file in files.distinct() - ENGLISH) parse(file)?.let { flatten(messages, "", it as JsonArray, english) }
        val fallback = HashMap<String, String>(8192).also { flatten(it, "", english.values, english) }
        return Catalog(locale, completions, messages, Catalog(ENGLISH, completions, fallback - messages.keys))
    }

    private fun parse(file: String): JsonElement? = try {
        Json.parseToJsonElement(application.assets.open("$ROOT/$file.json").bufferedReader().use { it.readText() })
    } catch (missing: FileNotFoundException) {
        null
    }

    /**
     * Only the English file has keys. _scripts/rspack/PackLocalesPlugin.js writes the values of the others
     * in its order, with 0 for missing ones and without those at the end.
     */
    private fun flatten(target: MutableMap<String, String>, prefix: String, values: Collection<JsonElement>, english: JsonObject) {
        for ((entry, value) in english.entries.zip(values)) {
            val key = if (prefix.isEmpty()) entry.key else "$prefix.${entry.key}"
            val group = entry.value as? JsonObject
            when {
                value is JsonPrimitive -> if (value.isString && value.content.isNotEmpty()) target[key] = value.content
                group != null -> flatten(target, key, if (value is JsonObject) value.values else value as JsonArray, group)
            }
        }
    }

    internal fun format(message: String, values: Array<out Pair<String, Any?>>): String {
        if ('{' !in message) return message
        return PLACEHOLDER.replace(message) { match ->
            match.groups[1]?.value
                ?: values.firstOrNull { it.first == match.groupValues[2] }?.second?.toString()
                ?: match.value
        }
    }
}

/** The message at a path of static/locales, such as `Settings.Theme Settings.UI Scale`. */
fun t(key: String, vararg values: Pair<String, Any?>): String {
    val message = Translations.catalog.raw(key) ?: return key
    return Translations.format(message.substringBefore(" | "), values)
}

/** The form of a message for a count, which also replaces `{count}`. */
fun tCount(key: String, count: Long): String {
    val catalog = Translations.catalog
    val message = catalog.raw(key) ?: return key
    return Translations.format(catalog.plural(key, message, count), arrayOf("count" to count))
}

/** The interface language for numbers. Arabic gets the digits that Chromium, and with it the core, writes. */
private val numberLanguage: String get() = Translations.catalog.locale.let { if (it.startsWith("ar")) "$it-u-nu-latn" else it }

/** A whole number in the digits of the interface language. */
fun formatNumber(number: Int): String = NumberFormat.getIntegerInstance(Locale.forLanguageTag(numberLanguage)).format(number)

/** How long ago something of this session was, such as `5 minutes ago`, for a Unix time in milliseconds. */
fun formatTimeAgo(time: Long): String {
    val minutes = (System.currentTimeMillis() - time) / 60_000
    val (count, unit) = when {
        minutes < 1 -> return t("Moments Ago")
        minutes < 60 -> minutes to RelativeDateTimeFormatter.RelativeUnit.MINUTES
        minutes < 24 * 60 -> minutes / 60 to RelativeDateTimeFormatter.RelativeUnit.HOURS
        else -> minutes / (24 * 60) to RelativeDateTimeFormatter.RelativeUnit.DAYS
    }
    return RelativeDateTimeFormatter.getInstance(ULocale.forLanguageTag(numberLanguage)).format(count.toDouble(), RelativeDateTimeFormatter.Direction.LAST, unit)
}
