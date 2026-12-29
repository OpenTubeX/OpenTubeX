package org.opentubex.app.shell.ui

import android.os.Build
import coil3.ImageLoader
import coil3.SingletonImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.crossfade
import coil3.gif.AnimatedImageDecoder
import coil3.gif.GifDecoder
import coil3.svg.SvgDecoder
import org.opentubex.app.items.cards.ThumbnailInterceptor
import okhttp3.Call

/**
 * Loads the interface's images through [client], which answers for the app's
 * proxy. Coil's own client could reach the network around it. A loader that
 * was set before stays.
 */
fun installImageLoader(client: () -> Call.Factory) = SingletonImageLoader.setSafe { context ->
    ImageLoader.Builder(context)
        .components {
            add(OkHttpNetworkFetcherFactory(callFactory = client))
            add(SvgDecoder.Factory())
            // GIFs in comments, and the animated previews of videos.
            add(if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) AnimatedImageDecoder.Factory() else GifDecoder.Factory())
            add(ThumbnailInterceptor())
        }
        .crossfade(true)
        .build()
}
