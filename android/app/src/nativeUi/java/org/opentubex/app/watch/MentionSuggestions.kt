package org.opentubex.app.watch

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.serialization.Serializable
import org.opentubex.app.core.t
import org.opentubex.app.design.Elevation
import org.opentubex.app.design.FtAvatar
import org.opentubex.app.design.Otx
import org.opentubex.app.design.PressStyle
import org.opentubex.app.design.SuggestionChoice
import org.opentubex.app.design.elevation
import org.opentubex.app.design.pressSurface
import org.opentubex.app.design.userText

@Serializable
internal data class MentionCandidate(val handle: String, val channelId: String, val thumbnail: String? = null)

/**
 * The people that a typed `@` can mean, below the field and over what follows.
 *
 * @param choice of the keys, which stay in the field
 */
@Composable
internal fun MentionSuggestions(people: List<MentionCandidate>, choice: SuggestionChoice, onPick: (MentionCandidate) -> Unit, onClose: () -> Unit) = AnchoredPopup(4.dp, alignsEnd = false, takesFocus = false, onClose) {
    val colors = Otx.colors
    val label = t("YouTube Account.Mention Suggestions")
    Column(
        Modifier
            .widthIn(max = 320.dp)
            .width(IntrinsicSize.Max)
            .elevation(Elevation.Menu, Otx.shapes.large)
            .background(colors.token("select-menu", colors.card), Otx.shapes.large)
            .padding(4.dp)
            .semantics { contentDescription = label },
    ) {
        people.forEachIndexed { index, person ->
            val interactions = remember { MutableInteractionSource() }
            val touched = colors.token("dropdown-item-hover-color", colors.pressed)
            Row(
                Modifier
                    .fillMaxWidth()
                    .pressSurface(interactions, PressStyle(if (index == choice.index) touched else Color.Transparent, touched, touched, radius = 12.dp * Otx.shapes.roundness, focus = colors.primary, focusContrast = colors.focusContrast))
                    .focusProperties { canFocus = false }
                    .clickable(interactions, null, role = Role.Button) { onPick(person) }
                    .semantics { selected = index == choice.index }
                    .padding(horizontal = 8.dp, vertical = 6.dp),
                Arrangement.spacedBy(12.dp),
                Alignment.CenterVertically,
            ) {
                FtAvatar(person.thumbnail, 24.dp)
                Text(person.handle, maxLines = 1, overflow = TextOverflow.Ellipsis, style = Otx.type.plain.userText())
            }
        }
    }
}
