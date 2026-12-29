package org.opentubex.app.platforms.chat

import android.util.Base64
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import coil3.ImageLoader
import coil3.Uri
import coil3.compose.AsyncImage
import coil3.decode.DataSource
import coil3.decode.ImageSource
import coil3.fetch.FetchResult
import coil3.fetch.Fetcher
import coil3.fetch.SourceFetchResult
import coil3.request.ImageRequest
import coil3.request.Options
import coil3.request.crossfade
import coil3.size.Size
import kotlinx.serialization.Serializable
import okio.Buffer
import org.opentubex.app.core.Core

@Serializable
private data class ImageUrl(val url: String)

/** Reads the images that came with a saved chat. Their addresses only work in the page of the core. */
private class SavedChatImage(private val url: String, private val options: Options) : Fetcher {
    override suspend fun fetch(): FetchResult {
        val bytes = Base64.decode(Core.call<ImageUrl, String>("twitchChat.image", ImageUrl(url)), Base64.DEFAULT)
        return SourceFetchResult(ImageSource(Buffer().write(bytes), options.fileSystem), null, DataSource.MEMORY)
    }

    class Factory : Fetcher.Factory<Uri> {
        override fun create(data: Uri, options: Options, imageLoader: ImageLoader): Fetcher? =
            if (data.scheme == "blob") SavedChatImage(data.toString(), options) else null
    }
}

/** How wide each emote is for its height, known once it has loaded. Emotes are as high as each other, but not as wide. */
private val ratios = mutableStateMapOf<String, Float>()
private const val MAX_RATIOS = 2000

internal fun ratioOf(images: List<String>): Float = images.maxOfOrNull { ratios[it] ?: 1f } ?: 1f

/** An emote, badge or avatar of a chat, animated where it is. It loads in its own size, so that nothing scales it twice. */
@Composable
internal fun ChatImage(url: String, contentDescription: String?, modifier: Modifier = Modifier, measures: Boolean = false) {
    val context = LocalContext.current
    val request = remember(url) {
        ImageRequest.Builder(context).data(url).size(Size.ORIGINAL).crossfade(false)
            .apply { if (url.startsWith("blob:")) fetcherFactory(SavedChatImage.Factory(), Uri::class) }
            .build()
    }
    AsyncImage(
        request, contentDescription, modifier,
        onSuccess = { state ->
            val image = state.result.image
            if (measures && url !in ratios && image.height > 0) {
                if (ratios.size >= MAX_RATIOS) ratios.clear()
                ratios[url] = (image.width.toFloat() / image.height).coerceIn(0.25f, 8f)
            }
        },
        contentScale = ContentScale.Fit,
    )
}

/** An emote with those that cover it. */
@Composable
internal fun EmoteImage(images: List<String>, name: String) = Box(Modifier.fillMaxSize(), Alignment.Center) {
    images.forEachIndexed { index, url -> ChatImage(url, if (index == 0) name else null, Modifier.fillMaxSize(), measures = true) }
}
