package org.opentubex.app.design

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import coil3.compose.AsyncImage
import coil3.compose.AsyncImagePainter
import coil3.request.ImageRequest
import kotlinx.coroutines.delay

/**
 * The picture of a channel or account. It shimmers while it loads, and shows a
 * person or [fallbackIcon] when there is none.
 */
@Composable
fun FtAvatar(
    url: String?,
    size: Dp,
    modifier: Modifier = Modifier,
    contentDescription: String? = null,
    fallbackIcon: String = "circle-user",
    fallbackTint: Color = Otx.colors.textTertiary,
    /** Its address no longer works, so that a caller can look for the new one. */
    onFailed: () -> Unit = {},
) {
    var state by remember(url) { mutableStateOf(if (url.isNullOrEmpty()) AvatarState.Missing else AvatarState.Loading) }
    // A lost connection is often back soon, so a failed picture gets a second chance.
    var attempt by remember(url) { mutableIntStateOf(0) }
    if (state == AvatarState.Missing && !url.isNullOrEmpty() && attempt == 0) LaunchedEffect(url) {
        delay(RETRY_MS)
        attempt = 1
    }
    Box(
        modifier
            .size(size)
            .then(if (state == AvatarState.Loading) Modifier.shimmer(CircleShape) else Modifier.clip(CircleShape))
            .then(if (contentDescription == null) Modifier else Modifier.semantics { this.contentDescription = contentDescription }),
        Alignment.Center,
    ) {
        if (state == AvatarState.Missing) FtIcon(fallbackIcon, null, Modifier.fillMaxSize(), fallbackTint)
        if (!url.isNullOrEmpty()) {
            val context = LocalContext.current
            val request = remember(url, attempt) { ImageRequest.Builder(context).data(url).memoryCacheKeyExtra("attempt", attempt.toString()).build() }
            AsyncImage(
                request, null, Modifier.fillMaxSize(),
                onState = {
                    if (it is AsyncImagePainter.State.Error && attempt > 0) onFailed()
                    state = when (it) {
                        is AsyncImagePainter.State.Success -> AvatarState.Shown
                        is AsyncImagePainter.State.Error -> AvatarState.Missing
                        else -> state
                    }
                },
                contentScale = ContentScale.Crop,
            )
        }
    }
}

private const val RETRY_MS = 3000L

private enum class AvatarState { Loading, Shown, Missing }
