package org.opentubex.app.platforms

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.LocalMinimumInteractiveComponentSize
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.layout.layout
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.Core
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.Otx
import org.opentubex.app.design.cardBackground
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.linkStyles
import org.opentubex.app.design.press
import org.opentubex.app.design.userText
import org.opentubex.app.items.ErrorMessage
import org.opentubex.app.items.ItemIcon
import org.opentubex.app.items.act
import org.opentubex.app.items.cards.WrapRow
import org.opentubex.app.items.cards.annotated
import org.opentubex.app.items.coreId
import org.opentubex.app.items.pageGaps
import org.opentubex.app.items.pageTopGap
import org.opentubex.app.items.sheets.OpenUrl
import org.opentubex.app.model.PageInput
import org.opentubex.app.model.PlatformError
import org.opentubex.app.model.PlatformName
import org.opentubex.app.model.RichText
import org.opentubex.app.shell.AvatarInput
import org.opentubex.app.shell.pages.PageState

/** Reaches over the padding of the page, for pictures that end at its edges. */
internal fun Modifier.bleed(side: Dp) = layout { measurable, constraints ->
    val extra = side.roundToPx() * 2
    val placeable = measurable.measure(constraints.copy(minWidth = constraints.maxWidth + extra, maxWidth = constraints.maxWidth + extra))
    layout(constraints.maxWidth, placeable.height) { placeable.place(-extra / 2, 0) }
}

/** Titles the tab, and loads the page again when it is pulled down. */
@Composable
internal fun PlatformPageState(page: PageState, title: String?, avatar: String?, isLoading: Boolean) {
    LaunchedEffect(page) { page.onRefresh = { Core.call<PageInput, Unit?>("page.reload", PageInput(page.coreId())) } }
    LaunchedEffect(page, isLoading) { page.setLoading(isLoading) }
    LaunchedEffect(page, title, avatar) {
        if (title != null) page.setTitle(title)
        if (avatar != null) Core.launch("shell.rememberAvatar", AvatarInput(page.route.fullPath, avatar))
    }
}

/** Why nothing shows, in a card that ends below it. */
@Composable
internal fun PlatformErrorPage(error: PlatformError, onRetry: () -> Unit) {
    val isNarrow = Otx.window.isNarrow
    Box((if (isNarrow) Modifier else Modifier.pageGaps(pageTopGap())).fillMaxSize(), Alignment.TopCenter) {
        ErrorMessage(error, onRetry, if (isNarrow) Modifier.cardBackground(RectangleShape) else Modifier.widthIn(max = 720.dp).cardBackground())
    }
}

/**
 * The platform, with facts about what the page shows, in a line that wraps.
 *
 * @param author who made it, between both
 */
@Composable
internal fun PlatformFacts(platform: PlatformName?, facts: List<String>, modifier: Modifier = Modifier, author: @Composable () -> Unit = {}) = WrapRow(12.dp, modifier, rowGap = 4.dp) {
    val style = Otx.type.plain
    if (platform != null) Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
        platform.icon?.let { ItemIcon(it, null, Modifier.size(iconSizeFor(style.fontSize)), Otx.colors.textTertiary) }
        Text(platform.name, color = Otx.colors.textTertiary, style = style)
    }
    author()
    for (fact in facts) Text(fact, color = Otx.colors.textTertiary, style = style)
}

@Composable
internal fun WebsiteButton(label: String?, url: String?, modifier: Modifier = Modifier) {
    if (label == null || url == null) return
    CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides 36.dp) {
        FtIconButton("arrow-up-right-from-square", label, { act("shell.openExternalLink", OpenUrl(url)) }, modifier, size = 36.dp)
    }
}

/** The first lines of a text, and all of it once the user asks for that. */
@Composable
internal fun ClampedText(text: RichText, onLink: (String) -> Unit, modifier: Modifier = Modifier, expands: Boolean = true) {
    var isExpanded by rememberSaveable { mutableStateOf(false) }
    var isCut by remember(text) { mutableStateOf(false) }
    val links = linkStyles()
    val shown = remember(text, links) { text.annotated(links, onLink) }
    Column(modifier.fillMaxWidth()) {
        Text(
            shown, style = Otx.type.plain.userText(), maxLines = if (isExpanded) Int.MAX_VALUE else 3, overflow = TextOverflow.Ellipsis,
            onTextLayout = { if (!isExpanded) isCut = it.hasVisualOverflow },
        )
        if (expands && (isCut || isExpanded)) Row(
            Modifier.padding(top = 4.dp).press { isExpanded = !isExpanded }, Arrangement.spacedBy(6.dp), Alignment.CenterVertically,
        ) {
            Text(t(if (isExpanded) "Description.Collapse Description" else "Description.Expand Description"), style = Otx.type.plain.copy(fontWeight = FontWeight.SemiBold))
            FtIcon(if (isExpanded) "angle-up" else "angle-down", null, Modifier.size(20.dp))
        }
    }
}
