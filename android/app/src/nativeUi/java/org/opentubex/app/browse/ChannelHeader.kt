package org.opentubex.app.browse

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.res.imageResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import kotlinx.serialization.Serializable
import org.opentubex.app.R
import org.opentubex.app.core.t
import org.opentubex.app.design.FieldAction
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.FtChannelName
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.FtTextField
import org.opentubex.app.design.IconButtonVariant
import org.opentubex.app.design.Otx
import org.opentubex.app.design.userText
import org.opentubex.app.items.OnFind
import org.opentubex.app.items.SubscribeButton
import org.opentubex.app.items.act
import org.opentubex.app.items.cards.ItemImage
import org.opentubex.app.items.sheets.showShareMenu
import org.opentubex.app.model.ChannelPage
import org.opentubex.app.model.ShareInput

@Serializable
private data class PinnedChannel(val id: String, val name: String, val thumbnail: String? = null)

@Serializable
private data class ChannelSearch(val page: String, val query: String)

private const val MAX_SEARCH_LENGTH = 255
/** From this width on, the actions of a channel are beside its name. */
private val BESIDE_ACTIONS = 660.dp

/** The banner, name and actions of a channel, and its tabs. */
@Composable
internal fun ChannelHeader(state: ChannelPage, page: String, modifier: Modifier, onTab: (String) -> Unit) = Column(modifier) {
    val window = Otx.window
    val width = window.width
    val isStacked = width <= 400.dp
    Banner(state.banner)
    Column(Modifier.padding(horizontal = 16.dp, vertical = 20.dp), Arrangement.spacedBy(20.dp)) {
        var isSearchOpen by rememberSaveable { mutableStateOf(false) }
        val query = state.content?.query
        LaunchedEffect(query) { if (!query.isNullOrEmpty()) isSearchOpen = true }
        OnFind { isSearchOpen = true }
        val showsSearchButton = state.canSearch && width <= 800.dp
        val actions = @Composable { Actions(state, isStacked, isSearchOpen.takeIf { showsSearchButton }) { isSearchOpen = !isSearchOpen } }
        BoxWithConstraints {
            // The actions move below the name before it gets hard to read.
            if (maxWidth < BESIDE_ACTIONS) Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
                Identity(state, isStacked)
                actions()
            } else Row(horizontalArrangement = Arrangement.spacedBy(20.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) { Identity(state, isStacked = false) }
                actions()
            }
        }
        if (state.error == null) {
            if (showsSearchButton) AnimatedVisibility(isSearchOpen) { SearchField(state, page, Modifier.fillMaxWidth(), focuses = query.isNullOrEmpty()) }
            Row(horizontalArrangement = Arrangement.spacedBy(32.dp), verticalAlignment = Alignment.CenterVertically) {
                OverflowTabs(state.tabs, state.tab, onTab, Modifier.weight(1f))
                if (state.canSearch && !showsSearchButton) SearchField(state, page, Modifier.width(220.dp), focuses = false)
            }
        }
    }
}

@Composable
private fun Banner(url: String?) {
    val window = Otx.window
    val height = (window.width * 0.13f).coerceIn(110.dp, maxOf(110.dp, window.height * 0.32f))
    val corner = 12.dp * Otx.shapes.roundness
    val shape = if (window.isNarrow) RectangleShape else RoundedCornerShape(topStart = corner, topEnd = corner)
    val pattern = ImageBitmap.imageResource(R.drawable.default_banner)
    Box(
        Modifier.fillMaxWidth().height(height).clip(shape).background(Color.Black).drawBehind {
            if (url != null) return@drawBehind
            // The pattern repeats at the height of the banner.
            val tile = IntSize((pattern.width * size.height / pattern.height).toInt().coerceAtLeast(1), size.height.toInt())
            for (x in 0..size.width.toInt() step tile.width) drawImage(pattern, dstOffset = IntOffset(x, 0), dstSize = tile)
        },
    ) { if (url != null) ItemImage(url, Modifier.fillMaxSize(), isContent = false) }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Identity(state: ChannelPage, isStacked: Boolean) {
    val name = Otx.type.pageTitle.copy(fontSize = 28.sp, lineHeight = 36.sp, letterSpacing = (-0.01).em, fontWeight = FontWeight.Bold, textAlign = if (isStacked) TextAlign.Center else TextAlign.Start).userText()
    val text = @Composable { modifier: Modifier ->
        Column(modifier, horizontalAlignment = if (isStacked) Alignment.CenterHorizontally else Alignment.Start) {
            FtChannelName(state.name, Modifier.semantics { heading() }, state.verified, state.artist, style = name, maxLines = Int.MAX_VALUE)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp, if (isStacked) Alignment.CenterHorizontally else Alignment.Start)) {
                val color = Otx.colors.textTertiary
                state.handle?.let { Text(it, color = color, style = Otx.type.plain.userText()) }
                // The dot stays with what follows it.
                state.subscribers?.let { Text(if (state.handle == null) it else "•  $it", color = color, style = Otx.type.plain) }
            }
        }
    }
    if (isStacked) Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(10.dp), Alignment.CenterHorizontally) {
        FtAvatar(state.avatar, 100.dp, fallbackTint = Otx.colors.text)
        text(Modifier)
    } else Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
        FtAvatar(state.avatar, 100.dp, fallbackTint = Otx.colors.text)
        text(Modifier.weight(1f))
    }
}

/** @param isSearchOpen null without a button for the search */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Actions(state: ChannelPage, isCentered: Boolean, isSearchOpen: Boolean?, onSearch: () -> Unit) {
    val canPin = state.error == null || state.pinned
    val canSubscribe = state.subscribeButton != null && (state.error == null || state.subscribeButton.subscribed)
    if (!canPin && !canSubscribe && !state.canShare) return
    val buttons = @Composable { shrinks: Modifier ->
        val inOrder = listOf<@Composable () -> Unit>(
            { if (canSubscribe) SubscribeButton(state.id, state.name, shrinks.padding(start = 5.dp, end = 9.dp), state.avatar, state.handle, initial = state.subscribeButton) },
            {
                if (canPin) FtIconButton(
                    if (state.pinned) "thumbtack-slash" else "thumbtack", t(if (state.pinned) "User Playlists.Unpin from Navigation" else "User Playlists.Pin to Navigation"),
                    { act("channel.togglePin", PinnedChannel(state.id, state.name, state.avatar)) }, variant = if (state.pinned) IconButtonVariant.Accent else IconButtonVariant.Plain,
                )
            },
            { if (state.canShare) FtIconButton("share-nodes", t("Share.Share Channel"), { showShareMenu(ShareInput("channel", state.id)) }) },
            {
                if (isSearchOpen != null && state.error == null) FtIconButton("magnifying-glass", t("Channel.Search Channel"), onSearch, Modifier.semantics { toggleableState = ToggleableState(isSearchOpen) }, if (isSearchOpen) IconButtonVariant.Accent else IconButtonVariant.Plain)
            },
        )
        // Subscribe leads on phones, and is at the end of wider windows.
        for (button in if (Otx.window.isNarrow) inOrder else inOrder.asReversed()) button()
    }
    if (isCentered) FlowRow(Modifier.fillMaxWidth(), Arrangement.Center, itemVerticalAlignment = Alignment.CenterVertically) { buttons(Modifier) }
    else Row(verticalAlignment = Alignment.CenterVertically) { buttons(Modifier.weight(1f, fill = false)) }
}

/** Searches the channel. An empty search returns to its tabs. */
@Composable
private fun SearchField(state: ChannelPage, page: String, modifier: Modifier, focuses: Boolean) {
    val shown = state.content?.query.orEmpty()
    var text by rememberSaveable(shown) { mutableStateOf(shown) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { if (focuses) runCatching { focus.requestFocus() } }
    OnFind { focus.requestFocus() }
    val search = { act("channel.search", ChannelSearch(page, text.trim())) }
    FtTextField(
        text,
        {
            text = it
            if (it.isEmpty() && shown.isNotEmpty()) act("channel.search", ChannelSearch(page, ""))
        },
        t("Channel.Search Channel"), modifier, icon = "magnifying-glass", placeholder = t("Form Inputs.Search Text Hint"), clearable = true,
        action = FieldAction("arrow-right", t("Search Bar.Search"), text.isNotEmpty(), search), onSubmit = search, maxLength = MAX_SEARCH_LENGTH, focusRequester = focus,
    )
}
