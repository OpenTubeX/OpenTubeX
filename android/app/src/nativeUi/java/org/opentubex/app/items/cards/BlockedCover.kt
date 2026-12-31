package org.opentubex.app.items.cards

import android.os.Build
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Otx
import org.opentubex.app.design.blursBackdrop
import org.opentubex.app.design.focusRing
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.recordsBackdrop
import org.opentubex.app.design.rememberBackdrop

/** Covers an entry that a block list matches. A tap shows it until the app closes. */
@Composable
internal fun BlockedCover(onReveal: () -> Unit, content: @Composable () -> Unit) {
    val interactions = remember { MutableInteractionSource() }
    val text = Otx.type.label.copy(fontWeight = FontWeight.SemiBold)
    // Without blur, which Android has since 12, only an opaque cover hides what is below.
    val opacity = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) 0.25f else 0.97f
    val backdrop = rememberBackdrop(Otx.colors.blurs.thumbnailBadge)
    Box(Modifier.clip(Otx.shapes.large)) {
        Box(Modifier.recordsBackdrop(backdrop).blur(16.dp).focusProperties { canFocus = false }.clearAndSetSemantics {}) { CompositionLocalProvider(LocalCardsAreCovered provides true, content) }
        Box(
            Modifier
                .matchParentSize()
                .background(Otx.colors.card.copy(alpha = opacity))
                .focusRing(interactions, 16.dp * Otx.shapes.roundness)
                .combinedClickable(interactions, indication = null, role = Role.Button, onClick = onReveal)
                .padding(8.dp),
            Alignment.Center,
        ) {
            Row(
                Modifier.blursBackdrop(backdrop, Otx.colors.blurs.thumbnailBadge, Otx.shapes.full).background(Otx.colors.thumbnailBadge, Otx.shapes.full).padding(horizontal = 14.dp, vertical = 8.dp),
                Arrangement.spacedBy(8.dp),
                Alignment.CenterVertically,
            ) {
                FtIcon("eye", null, Modifier.size(iconSizeFor(text.fontSize)), Otx.colors.text)
                Text(t("Global.Show Blocked Item"), textAlign = TextAlign.Center, style = text)
            }
        }
    }
}
