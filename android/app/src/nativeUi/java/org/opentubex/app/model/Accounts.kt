package org.opentubex.app.model

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable

/** The slice `accounts.youTube`. */
@Immutable
@Serializable
data class YouTubeAccount(val channels: List<YouTubeAccountChannel> = emptyList(), val switching: Boolean = false)

/** [pageId] is null for the account's own channel. */
@Immutable
@Serializable
data class YouTubeAccountChannel(val pageId: String? = null, val name: String = "", val handle: String? = null, val avatar: String? = null, val selected: Boolean = false)
