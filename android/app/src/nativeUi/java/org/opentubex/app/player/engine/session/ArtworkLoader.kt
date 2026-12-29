package org.opentubex.app.player.engine.session

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.util.BitmapLoader
import androidx.media3.common.util.UnstableApi
import com.google.common.util.concurrent.ListenableFuture
import com.google.common.util.concurrent.ListeningExecutorService
import com.google.common.util.concurrent.MoreExecutors
import java.io.IOException
import java.util.concurrent.Executors
import org.opentubex.app.PlayerPlatform

/** Loads the thumbnail for the media controls through the app's proxy, and only from public addresses. */
@OptIn(UnstableApi::class)
internal class ArtworkLoader : BitmapLoader {
    override fun supportsMimeType(mimeType: String): Boolean = mimeType.startsWith("image/")

    override fun decodeBitmap(data: ByteArray): ListenableFuture<Bitmap> = EXECUTOR.submit<Bitmap> {
        BitmapFactory.decodeByteArray(data, 0, data.size) ?: throw IOException("The artwork cannot be read")
    }

    override fun loadBitmap(uri: Uri): ListenableFuture<Bitmap> = EXECUTOR.submit<Bitmap> {
        PlayerPlatform.loadArtwork(uri.toString()) ?: throw IOException("The artwork cannot be loaded")
    }

    private companion object {
        val EXECUTOR: ListeningExecutorService =
            MoreExecutors.listeningDecorator(Executors.newSingleThreadExecutor { task -> Thread(task, "media-artwork").apply { isDaemon = true } })
    }
}
