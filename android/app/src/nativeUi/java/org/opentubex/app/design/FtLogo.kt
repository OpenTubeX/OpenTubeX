package org.opentubex.app.design

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import org.opentubex.app.R

/** The app's logo in the colors that the theme gives it, as the header and its previews show it. */
@Composable
fun FtLogo(modifier: Modifier = Modifier, showsName: Boolean = false) = Row(modifier, Arrangement.spacedBy(5.dp), Alignment.CenterVertically) {
    LogoMark(Modifier.size(25.dp))
    if (showsName) LogoName(Modifier.offset(y = 1.dp).height(17.dp))
}

/** The logo with its name as wide as it may be. The parts have the sizes of FtLogoFull.vue. */
@Composable
fun FtLogoFull(modifier: Modifier = Modifier) = Row(
    modifier.aspectRatio(673.262f / 132f).wrapContentHeight(unbounded = true),
    verticalAlignment = Alignment.CenterVertically,
) {
    LogoMark(Modifier.weight(196f).aspectRatio(1f))
    Spacer(Modifier.weight(40.24f))
    LogoName(Modifier.weight(437.02f).aspectRatio(1667.92f / 282.422f))
}

@Composable
internal fun LogoMark(modifier: Modifier) =
    Image(painterResource(R.drawable.logo_mark), null, modifier, colorFilter = ColorFilter.tint(Otx.colors.run { token("logo-primary-color", text) }))

@Composable
private fun LogoName(modifier: Modifier) = Image(
    painterResource(R.drawable.logo_wordmark), null, modifier, contentScale = ContentScale.FillHeight,
    colorFilter = ColorFilter.tint(Otx.colors.run { token("logo-secondary-color", text) }),
)
