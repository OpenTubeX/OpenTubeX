package org.opentubex.app.items

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import org.opentubex.app.core.t
import org.opentubex.app.design.FtChoiceTiles
import org.opentubex.app.design.Otx
import org.opentubex.app.design.Tab

/** Which saved videos a list of recommendations leaves out. */
@Composable
internal fun RecommendationSavedChoice(hidden: String, onChange: (String) -> Unit, modifier: Modifier = Modifier, description: String? = null) = Column(modifier) {
    RecommendationHeading(t("Home Page.Hide saved videos"))
    FtChoiceTiles(
        listOf(
            Tab("off", t("Home Page.Hide saved off"), "eye"),
            Tab("favoritesAndWatchLater", t("Home Page.Hide saved favorites and Watch Later"), "heart"),
            Tab("allPlaylists", t("Home Page.Hide saved all playlists"), "bookmark"),
        ),
        hidden, onChange,
    )
    if (description != null) RecommendationDescription(description, Modifier.padding(top = 12.dp))
}

@Composable
internal fun RecommendationHeading(text: String) =
    Text(text, Modifier.padding(top = 12.dp, bottom = 8.dp).semantics { heading() }, style = Otx.type.plain.copy(fontWeight = FontWeight.SemiBold))

@Composable
internal fun RecommendationDescription(text: String, modifier: Modifier = Modifier) = Text(text, modifier, Otx.colors.textSecondary, style = Otx.type.body)
