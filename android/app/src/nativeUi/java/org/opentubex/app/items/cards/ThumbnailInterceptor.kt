package org.opentubex.app.items.cards

import android.net.ConnectivityManager
import coil3.intercept.Interceptor
import coil3.network.HttpException
import coil3.request.ErrorResult
import coil3.request.ImageResult
import coil3.request.SuccessResult
import coil3.size.Dimension
import org.opentubex.app.core.Settings

/** Loads YouTube's thumbnails in the size that a slot needs, and in the next smaller one where a video lacks it. */
internal class ThumbnailInterceptor : Interceptor {
    override suspend fun intercept(chain: Interceptor.Chain): ImageResult {
        val url = chain.request.data as? String ?: return chain.proceed()
        val savesData = when (Settings.get("thumbnailDataSaverMode", "off")) {
            "always" -> true
            "metered" -> chain.request.context.getSystemService(ConnectivityManager::class.java).isActiveNetworkMetered
            else -> false
        }
        var next: String = ThumbnailUrls.preferred(url, savesData, (chain.size.width as? Dimension.Pixels)?.px)
        while (true) {
            val result = chain.withRequest(chain.request.newBuilder().data(next).build()).proceed()
            val isMissing = when (result) {
                is SuccessResult -> ThumbnailUrls.isPlaceholder(next, result.image.width, result.image.height)
                is ErrorResult -> (result.throwable as? HttpException)?.response?.code == 404
            }
            if (result is SuccessResult && !isMissing) return result
            val smaller = ThumbnailUrls.smaller(next) ?: return result
            // Other errors can be temporary.
            if (isMissing) ThumbnailUrls.rememberMissing(next, smaller)
            next = smaller
        }
    }
}
