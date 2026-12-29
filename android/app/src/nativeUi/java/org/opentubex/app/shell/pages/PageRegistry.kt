package org.opentubex.app.shell.pages

import androidx.compose.runtime.Composable
import org.opentubex.app.shell.Route

/**
 * A screen of the app.
 *
 * @param pattern the path with `:name` for parameters and `?` after optional ones, as in
 *   src/renderer/router/index.js, such as `/channel/:id/:currentTab?`
 */
class PageDefinition(
    pattern: String,
    val content: @Composable (PageState) -> Unit,
) {
    private val parts = pattern.split('/').filter(String::isNotEmpty)
    private val required = parts.count { !it.endsWith('?') }

    fun matches(path: String): Boolean {
        val segments = path.split('/').filter(String::isNotEmpty)
        if (segments.size !in required..parts.size) return false
        return segments.withIndex().all { (index, segment) -> parts[index].startsWith(':') || parts[index] == segment }
    }
}

/** The screens that the other areas provide. They register at startup, before the first page shows. */
object PageRegistry {
    private val pages = ArrayList<PageDefinition>()

    fun register(vararg patterns: String, content: @Composable (PageState) -> Unit) {
        patterns.mapTo(pages) { PageDefinition(it, content) }
    }

    fun find(route: Route): PageDefinition? = pages.find { it.matches(route.path) }
}
