package org.opentubex.app

import android.content.Context
import android.graphics.Bitmap
import android.graphics.drawable.Icon
import android.net.Network
import android.net.NetworkCapabilities
import android.view.KeyEvent
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import java.net.URL
import okhttp3.OkHttpClient

/**
 * The network and system code of this package that the native player uses. Its
 * Java classes are only visible in here.
 */
internal object PlayerPlatform {
    const val PLAYBACK_CHANNEL = OpenTubeXNotificationChannels.MEDIA_PLAYBACK_ID

    /** Media of googlevideo, over connections that the app's proxy settings apply to. */
    val googleVideoClient: OkHttpClient get() = GoogleVideoHttp.mediaClient()

    /** Like [googleVideoClient], but redirects are reported as failures. */
    val sabrClient: OkHttpClient get() = GoogleVideoHttp.sabrClient()

    @Volatile private var externalClient: OkHttpClient? = null

    /** Follows redirects of other sites without passing on the credentials of the first one. */
    fun externalStreamClient(context: Context): OkHttpClient = externalClient ?: synchronized(this) {
        externalClient ?: ExternalStreamRedirects.client().newBuilder().apply {
            // Lite builds omit the Rumble HTTP helper along with yt-dlp.
            if (BuildConfig.BUNDLES_YT_DLP) addInterceptor(RumbleManifestTransport(context.applicationContext))
        }.build().also { externalClient = it }
    }

    /** The headers and cookies that yt-dlp needs for a stream. Null for URLs it did not register. */
    fun externalStreamHeaders(url: String): Map<String, String>? =
        runCatching { URL(url) }.getOrNull()?.let(ExternalStreamRequestRegistry.shared()::headersFor)

    fun isSabrUrl(url: String): Boolean = runCatching { SabrRequestRegistry.isAllowedUrl(URL(url)) }.getOrDefault(false)

    /** Loads artwork with the size and address limits of the media notification. Blocks its thread. */
    fun loadArtwork(url: String): Bitmap? = AndroidMediaArtwork.loadBlocking(url)

    /** An icon that System UI can draw in a Picture-in-Picture window, also for an app of a work profile. */
    fun pictureInPictureIcon(context: Context, @DrawableRes id: Int): Icon = AndroidMediaSessionService.pictureInPictureIcon(context, id)

    fun createNotificationChannels(context: Context) = OpenTubeXNotificationChannels.createAll(context)

    /** A text of the Android resources in the language of the app, which can differ from the one of the device. */
    fun text(context: Context, @StringRes id: Int): String = AppLocale.localize(context).getString(id)

    fun isTelevision(context: Context): Boolean = Television.isTelevision(context)

    /** A TV can also pass on the keys of a remote as if a keyboard had sent them. */
    fun isRemoteKey(context: Context, event: KeyEvent): Boolean = Television.isRemoteDpadKey(event) || Television.isTelevision(context)

    /** Calls back when the mobile network starts or stops roaming, where network callbacks leave it out. */
    fun followRoaming(context: Context, onChange: () -> Unit): () -> Unit = NetworkRoaming(context) { _, _ -> onChange() }::listen

    fun isRoaming(context: Context, network: Network, capabilities: NetworkCapabilities): Boolean = NetworkRoaming.isRoaming(context, network, capabilities)

    /** Subscription refreshes hold back while a video plays. */
    fun setPlaybackActive(active: Boolean) = SubscriptionRefreshWebView.setPlaybackActive(active)
}
