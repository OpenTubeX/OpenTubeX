package org.opentubex.app.platforms

import android.net.Uri
import org.opentubex.app.model.ChosenFilters
import org.opentubex.app.model.PlatformFilters
import org.opentubex.app.shell.Route

/** The values of a parameter that an address can repeat, such as the languages of a filter. */
internal fun Route.all(name: String): List<String> = pairs().filter { it.first == name && it.second.isNotEmpty() }.map { it.second }

private fun Route.pairs(): List<Pair<String, String>> = fullPath.substringAfter('?', "").substringBefore('#').split('&').filter(String::isNotEmpty)
    .map { Uri.decode(it.substringBefore('=')) to Uri.decode(it.substringAfter('=', "").replace("+", " ")) }

/** The same page with other values for some parameters. An empty list leaves one out. */
internal fun Route.withAll(changes: Map<String, List<String>>): Route {
    val kept = pairs().filter { it.first !in changes }
    val pairs = kept + changes.flatMap { (name, values) -> values.filter(String::isNotEmpty).map { name to it } }
    val query = pairs.joinToString("&") { (name, value) -> "${Uri.encode(name)}=${Uri.encode(value)}" }
    return Route(if (query.isEmpty()) path else "$path?$query")
}

/** The filters in an address, which going back and saved tabs restore. */
internal val Route.filters: ChosenFilters
    get() = ChosenFilters(sort = query["sort"], type = query["type"], languages = all("language"), tags = all("tag"))

/** The address for changed filters. What is the default stays out of it. */
internal fun Route.withFilters(shown: PlatformFilters, change: ChosenFilters): Route = withAll(
    mapOf(
        "sort" to listOfNotNull((change.sort ?: shown.sort).takeIf { it != shown.defaultSort }),
        "type" to listOf(change.type ?: shown.type),
        "language" to (change.languages ?: shown.languages),
        "tag" to (change.tags ?: shown.tags),
    ),
)
