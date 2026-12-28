package org.opentubex.app.shell.panels

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.serialization.Serializable
import org.opentubex.app.library.ask

@Serializable
private data class ProfileQuery(val query: String)

/** The IDs of the profiles that match a query, null for all of them. */
internal data class ProfileMatches(val query: String, val ids: Set<String>?)

/** Narrows a list of profiles by their names. */
@Stable
internal class ProfileSearch {
    var query by mutableStateOf("")
    internal var matches by mutableStateOf(ProfileMatches("", null))
    /** Whether the matches are those of the query, and not of an earlier one, whose place they take a moment later. */
    val isCurrent get() = matches.query == query

    fun shows(id: String) = matches.ids?.contains(id) != false
}

/** @param profiles whose changes can change what matches */
@Composable
internal fun rememberProfileSearch(profiles: Any?): ProfileSearch {
    val search = remember { ProfileSearch() }
    LaunchedEffect(search.query, profiles) {
        val query = search.query
        val ids = if (query.isBlank()) null else ask<ProfileQuery, List<String>>("profiles.find", ProfileQuery(query))?.toSet() ?: return@LaunchedEffect
        search.matches = ProfileMatches(query, ids)
    }
    return search
}
