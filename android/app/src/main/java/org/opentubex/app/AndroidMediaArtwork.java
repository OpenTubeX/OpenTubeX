package org.opentubex.app;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.concurrent.Executor;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.HttpUrl;
import okhttp3.Interceptor;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

/** Cancellable artwork loading, isolated from playback and notification state. */
final class AndroidMediaArtwork {
    static final int MAX_ARTWORK_BYTES = 5 * 1024 * 1024;
    static final int MAX_ARTWORK_DIMENSION = 2048;
    private static final int MAX_REDIRECTS = 5;
    private static final String EMBEDDED_PREFIX = "data:image/jpeg;base64,";
    private static final OkHttpClient CLIENT = new OkHttpClient.Builder()
        .proxyAuthenticator(AndroidProxy.proxyAuthenticator())
        .followRedirects(false).followSslRedirects(false)
        .addInterceptor(AndroidMediaArtwork::followRedirects)
        .connectTimeout(5, TimeUnit.SECONDS).readTimeout(5, TimeUnit.SECONDS)
        .callTimeout(10, TimeUnit.SECONDS)
        .eventListener(OkHttpCancellation.LISTENER).build();
    private final OkHttpClient client = CLIENT;
    private final Executor delivery;
    private Call call;

    AndroidMediaArtwork(Executor delivery) { this.delivery = delivery; }

    /** Checks the address of every hop, which OkHttp's own redirects would skip. */
    private static Response followRedirects(Interceptor.Chain chain) throws IOException {
        HttpUrl url = chain.request().url();
        var authorization = chain.request().tag(HomeWidgets.Authorization.class);
        for (int redirects = 0; redirects <= MAX_REDIRECTS && isSafeArtworkUrl(url); redirects++) {
            Request.Builder request = chain.request().newBuilder().url(url);
            // Credentials go only to the instance's own origin.
            if (authorization != null && authorization.appliesTo(url)) request.header("Authorization", authorization.value());
            Response response = chain.proceed(request.build());
            if (!response.isRedirect()) return response;
            String location = response.header("Location");
            response.close();
            url = location == null ? null : url.resolve(location);
        }
        throw new IOException("Unsafe artwork address or too many redirects");
    }

    /** Loads artwork on the calling thread with the same limits, or returns null. */
    static Bitmap loadBlocking(String source) {
        byte[] encoded = download(source, null);
        return encoded == null ? null : decodeArtwork(encoded);
    }

    /** Downloads an encoded image on the calling thread, or returns null. */
    static byte[] download(String source, HomeWidgets.Authorization authorization) {
        byte[] embedded = readEmbedded(source);
        if (embedded != null) return embedded;
        HttpUrl url = HttpUrl.parse(source);
        if (url == null) return null;
        Request request = new Request.Builder().url(url).tag(HomeWidgets.Authorization.class, authorization).build();
        try (Response response = CLIENT.newCall(request).execute()) {
            return readArtwork(response);
        } catch (IOException | RuntimeException ignored) {
            // A missing image must not stop a notification or widget.
            return null;
        }
    }

    /** Replaces the artwork that is still loading, if any. */
    void load(String source, Consumer<Bitmap> listener) {
        cancel();
        byte[] embedded = readEmbedded(source);
        if (embedded != null) {
            Bitmap bitmap = decodeArtwork(embedded);
            if (bitmap != null) listener.accept(bitmap);
            return;
        }
        HttpUrl url = HttpUrl.parse(source);
        if (url == null) return;
        call = client.newCall(new Request.Builder().url(url).build());
        call.enqueue(new Callback() {
            // Artwork failure must not interrupt playback.
            @Override public void onFailure(Call call, IOException error) {}

            @Override public void onResponse(Call call, Response response) throws IOException {
                try (response) {
                    byte[] encoded = readArtwork(response);
                    Bitmap bitmap = encoded == null || call.isCanceled() ? null : decodeArtwork(encoded);
                    if (bitmap == null) return;
                    delivery.execute(() -> {
                        if (call.isCanceled()) bitmap.recycle();
                        else listener.accept(bitmap);
                    });
                }
            }
        });
    }

    /** The cover of a local file, which comes in its address, or null for other addresses. */
    private static byte[] readEmbedded(String source) {
        if (!source.startsWith(EMBEDDED_PREFIX)) return null;
        try {
            return Base64.decode(source.substring(EMBEDDED_PREFIX.length()), Base64.DEFAULT);
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    void cancel() { if (call != null) call.cancel(); }

    private static byte[] readArtwork(Response response) throws IOException {
        return response.isSuccessful() ? readArtworkBytes(response.body().byteStream(), response.body().contentLength()) : null;
    }

    static byte[] readArtworkBytes(InputStream input, long contentLength) throws IOException {
        if (contentLength > MAX_ARTWORK_BYTES) return null;

        int initialSize = contentLength > 0 ? (int) contentLength : 8192;
        ByteArrayOutputStream output = new ByteArrayOutputStream(initialSize);
        byte[] buffer = new byte[8192];
        int read;
        while ((read = input.read(buffer)) != -1) {
            if (output.size() + read > MAX_ARTWORK_BYTES) return null;
            output.write(buffer, 0, read);
        }
        return output.toByteArray();
    }

    private static Bitmap decodeArtwork(byte[] encoded) {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(encoded, 0, encoded.length, bounds);
        int sampleSize = calculateArtworkSampleSize(bounds.outWidth, bounds.outHeight);
        if (sampleSize == 0) return null;

        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inScaled = false;
        options.inSampleSize = sampleSize;
        options.inPreferredConfig = Bitmap.Config.ARGB_8888;
        Bitmap decoded = BitmapFactory.decodeByteArray(encoded, 0, encoded.length, options);
        if (
            decoded != null &&
            (
                !hasSafeArtworkDimensions(decoded.getWidth(), decoded.getHeight()) ||
                decoded.getByteCount() > MAX_ARTWORK_DIMENSION * MAX_ARTWORK_DIMENSION * 4
            )
        ) {
            decoded.recycle();
            return null;
        }
        return decoded;
    }

    static int calculateArtworkSampleSize(int width, int height) {
        if (width <= 0 || height <= 0) return 0;

        int sampleSize = 1;
        while (!hasSafeArtworkDimensions(
            (int) (((long) width + sampleSize - 1) / sampleSize),
            (int) (((long) height + sampleSize - 1) / sampleSize)
        )) {
            sampleSize *= 2;
        }
        return sampleSize;
    }

    static boolean hasSafeArtworkDimensions(int width, int height) {
        return width > 0 && height > 0 && width <= MAX_ARTWORK_DIMENSION && height <= MAX_ARTWORK_DIMENSION;
    }

    static boolean isSafeArtworkUrl(HttpUrl url) {
        if (url == null || !url.isHttps() || AndroidProxyRelay.isLoopbackName(url.host())) return false;
        // Only localhost and IP literals are checked. The app's proxy relay resolves other
        // hostnames, and one that leads to the local network, such as a self-hosted
        // instance's, stays allowed.
        try {
            CastMediaDestinations.validate(url);
            return true;
        } catch (IOException ignored) { return false; }
    }
}
