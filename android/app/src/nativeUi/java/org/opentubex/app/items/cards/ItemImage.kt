package org.opentubex.app.items.cards

import android.os.Build
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.BlurredEdgeTreatment
import androidx.compose.ui.draw.blur
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import coil3.compose.AsyncImagePainter
import coil3.request.ImageRequest
import coil3.size.Size
import kotlinx.coroutines.delay
import org.opentubex.app.R
import org.opentubex.app.core.rememberSetting
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.Grayscale
import org.opentubex.app.design.Otx
import org.opentubex.app.design.shimmer

private const val RETRY_MS = 3000L

private enum class ImageState { Loading, Shown, Failed }

/**
 * A picture that shimmers while it loads, and tries once more after a failure.
 *
 * @param fallbackIcon shows when there is no picture. Without one that is the app's gray thumbnail.
 * @param isContent whether it is a thumbnail or other content, which the grayscale and blur settings cover
 */
@Composable
fun ItemImage(
    url: String?,
    modifier: Modifier = Modifier,
    contentScale: ContentScale = ContentScale.Crop,
    fallbackIcon: String? = null,
    fallbackSize: Dp = 32.dp,
    isContent: Boolean = true,
    isDownloaded: Boolean = false,
) {
    var state by remember(url) { mutableStateOf(if (url.isNullOrEmpty()) ImageState.Failed else ImageState.Loading) }
    var attempt by remember(url) { mutableIntStateOf(0) }
    if (state == ImageState.Failed && !url.isNullOrEmpty() && attempt == 0) LaunchedEffect(url) {
        delay(RETRY_MS)
        attempt = 1
    }
    val blurs by rememberSetting("blurThumbnails", false)
    val filter = if (isContent) Grayscale.contentFilter(isDownloaded) else null
    Box(modifier.then(if (state == ImageState.Loading) Modifier.shimmer(RectangleShape) else Modifier)) {
        if (state == ImageState.Failed) Fallback(fallbackIcon, fallbackSize)
        if (!url.isNullOrEmpty()) {
            val context = LocalContext.current
            val softens = isContent && blurs
            val model = remember(url, attempt, softens) {
                ImageRequest.Builder(context).data(url).memoryCacheKeyExtra("attempt", attempt.toString())
                    // Android has had no blur before 12, so a picture of a few pixels is spread over the slot instead.
                    .apply { if (softens && Build.VERSION.SDK_INT < Build.VERSION_CODES.S) size(Size(16, 9)) }
                    .build()
            }
            AsyncImage(
                model, null,
                Modifier.fillMaxSize().then(if (softens) Modifier.blur(20.dp, BlurredEdgeTreatment.Rectangle) else Modifier),
                onState = {
                    state = when (it) {
                        is AsyncImagePainter.State.Success -> ImageState.Shown
                        is AsyncImagePainter.State.Error -> ImageState.Failed
                        else -> state
                    }
                },
                contentScale = contentScale,
                colorFilter = filter,
            )
        }
    }
}

@Composable
private fun BoxScope.Fallback(icon: String?, size: Dp) {
    if (icon == null) Image(painterResource(R.drawable.thumbnail_placeholder), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
    else Box(Modifier.fillMaxSize().background(Otx.colors.cardInset), Alignment.Center) { FtIcon(icon, null, Modifier.size(size), Otx.colors.textTertiary) }
}
