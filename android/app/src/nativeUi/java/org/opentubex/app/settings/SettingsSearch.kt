package org.opentubex.app.settings

import android.content.res.Configuration
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.serialization.Serializable
import org.opentubex.app.core.Core
import org.opentubex.app.core.CoreException
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.core.t
import org.opentubex.app.design.*

private const val PAGE = 50

/** A place in the settings that a search or a related setting leads to, see src/nativeCore/api/settingsSearch.js. */
@Immutable
@Serializable
internal class SettingMatch(
    val category: String,
    val tab: String? = null,
    val subpages: List<String> = emptyList(),
    val subpageTab: String? = null,
    val previewMode: String? = null,
    val row: String? = null,
    val section: String? = null,
    /** [WHOLE_PAGE] or [PAGE_TAB] for a match that names the place itself. */
    val whole: String? = null,
    val label: String = "",
    val location: String = "",
    val icon: String? = null,
    val hue: Float = 0f,
    val labelParts: List<LabelPart> = emptyList(),
    /** What `#` followed by the tag's name filters by: `performance` or `new`. */
    val tags: List<String> = emptyList(),
)

@Immutable
@Serializable
internal class LabelPart(val text: String, val match: Boolean = false)

@Serializable
private data class SearchInput(val query: String, val limit: Int, val phoneLayout: Boolean, val tabletLayout: Boolean)

@Immutable
@Serializable
private class SearchPage(val total: Int = 0, val results: List<SettingMatch> = emptyList())

/** What Enter opens in the search field, also before the results show. */
internal fun SettingsScope.openBestMatch(window: OtxWindow, focus: FocusManager) = actions.run {
    val query = place.query.trim()
    if (query.isEmpty()) return@run
    val best = Core.call<SearchInput, SearchPage>("settings.search", SearchInput(query, 1, window.isPhone, window.isTablet)).results.firstOrNull()
    if (best == null || place.query.trim() != query) return@run
    focus.clearFocus()
    place.open(best)
}

/** The settings whose name, keywords or description contain the query, best first. */
@Composable
internal fun SearchResults(modifier: Modifier) {
    val place = LocalSettingsScope.current.place
    val window = Otx.window
    val list = rememberLazyListState()
    var limit by remember { mutableStateOf(PAGE) }
    var found by remember { mutableStateOf<SearchPage?>(null) }
    LaunchedEffect(window.isPhone, window.isTablet) {
        // Settings that the user has seen lose their tag.
        snapshotFlow { Triple(place.query.trim(), limit, SettingsPages.newSettings) }.distinctUntilChanged().collectLatest { (query, count) ->
            if (query.isEmpty()) return@collectLatest
            try {
                found = Core.call<SearchInput, SearchPage>("settings.search", SearchInput(query, count, window.isPhone, window.isTablet))
            } catch (error: CoreException) {
                found = SearchPage()
            }
        }
    }
    LaunchedEffect(Unit) {
        snapshotFlow { place.query }.collect {
            limit = PAGE
            list.scrollToItem(0)
        }
    }
    // More follow when the end comes into view.
    LaunchedEffect(Unit) {
        snapshotFlow { (list.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0) >= limit - 5 && (found?.total ?: 0) > limit }
            .distinctUntilChanged().filter { it }.collect { limit += PAGE }
    }

    val focus = LocalFocusManager.current
    val shownTags = shownTags(place.query)
    // The tiles of TVs, which nobody taps, stay lower. See the media query in Settings.css.
    val tagsBeside = !window.isNarrow && LocalConfiguration.current.touchscreen == Configuration.TOUCHSCREEN_NOTOUCH
    val results = found ?: return
    BoxWithConstraints(modifier, Alignment.TopCenter) {
        val bottom = maxOf(LocalPageInsets.current.calculateBottomPadding(), WindowInsets.ime.asPaddingValues().calculateBottomPadding())
        if (results.results.isEmpty()) {
            Box(Modifier.fillMaxSize().padding(bottom = bottom).padding(24.dp).semantics { liveRegion = LiveRegionMode.Polite }, Alignment.Center) {
                Text(t("Settings.No Settings Found"), color = Otx.colors.textSecondary, style = Otx.type.body)
            }
            return@BoxWithConstraints
        }
        val margin = pageMargin
        val side = maxOf(margin, (maxWidth - 880.dp) / 2)
        LazyColumn(Modifier.fillMaxSize().ftScrollbar(list), list, PaddingValues(side, margin, side, margin + bottom), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            itemsIndexed(results.results, contentType = { _, _ -> "tile" }) { index, match ->
                SettingsTile(match.icon, match.hue, index == 0, index == results.results.lastIndex, {
                    // The search field stays above the page, where it would keep the keyboard open.
                    focus.clearFocus()
                    place.open(match)
                }, Modifier.fillMaxWidth(), spacious = true) {
                    val tags = match.tags.filter(shownTags::contains).joinToString(" ") { "#${tagName(it)}" }
                    Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(match.markedLabel(), style = Otx.type.field)
                            if (match.location.isNotEmpty()) Text(match.location, color = Otx.colors.textSecondary, maxLines = if (tagsBeside) 1 else Int.MAX_VALUE, overflow = TextOverflow.Ellipsis, style = Otx.type.supporting)
                            if (tags.isNotEmpty() && !tagsBeside) Text(tags, color = Otx.colors.textSecondary, style = Otx.type.supporting)
                        }
                        if (tags.isNotEmpty() && tagsBeside) Text(tags, color = Otx.colors.textSecondary, textAlign = TextAlign.End, style = Otx.type.supporting)
                    }
                }
            }
        }
    }
}

/** The tags show what to type while a query uses them, and beside the settings that have their indicator. */
@Composable
private fun shownTags(query: String): Set<String> {
    val marksImpact by rememberSetting("showPerformanceImpactIndicators", false)
    val marksNew by rememberSetting("showNewSettingIndicators", true)
    val queryHasTag = remember(query) { QUERY_TAG.containsMatchIn(query) }
    return setOfNotNull("performance".takeIf { queryHasTag || marksImpact }, "new".takeIf { queryHasTag || marksNew })
}

private val QUERY_TAG = Regex("(?:^|\\s)[#＃]")

private fun tagName(tag: String): String = t(if (tag == "new") "Global.New" else "Settings.Performance Impact.Label").filterNot(Char::isWhitespace)

private fun SettingMatch.markedLabel() = buildAnnotatedString {
    for (part in labelParts) if (part.match) withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(part.text) } else append(part.text)
}
