package org.opentubex.app;

import java.util.Map;
import java.util.concurrent.TimeUnit;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;

/**
 * Sends the WebView's googlevideo requests over pooled connections. Opening a
 * connection per request costs a tunnel through the app's proxy relay and a TLS
 * handshake before every media segment. Pooled connections negotiate HTTP/2,
 * so parallel segment requests share one connection. Changing the proxy closes
 * the relay's tunnels, so no request keeps the previous route.
 */
final class GoogleVideoHttp {
    static final int CONNECT_TIMEOUT_MS = 15_000;
    static final int READ_TIMEOUT_MS = 30_000;

    private static final OkHttpClient SABR_CLIENT = new OkHttpClient.Builder()
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(CONNECT_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        .readTimeout(READ_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        .proxyAuthenticator(AndroidProxy.proxyAuthenticator())
        .eventListener(OkHttpCancellation.LISTENER)
        .build();
    // googlevideo can redirect a media request to another of its servers.
    // Shares the SABR client's connections.
    private static final OkHttpClient MEDIA_CLIENT = SABR_CLIENT.newBuilder()
        .followRedirects(true)
        .build();

    private GoogleVideoHttp() {}

    /** Follows redirects to other HTTPS servers */
    static OkHttpClient mediaClient() { return MEDIA_CLIENT; }

    /** Leaves redirects to the caller, as SABR reports them as failures */
    static OkHttpClient sabrClient() { return SABR_CLIENT; }

    /**
     * @param body {@code null} for requests without one
     */
    static Request request(String url, String method, Map<String, String> headers, byte[] body) {
        Request.Builder builder = new Request.Builder()
            .url(url)
            .method(method, body == null ? null : RequestBody.create(body, null));
        for (Map.Entry<String, String> header : headers.entrySet()) {
            try {
                builder.header(header.getKey(), header.getValue());
            } catch (IllegalArgumentException ignored) {
                // A name or value HTTP cannot carry, which the server never needed
            }
        }
        return builder.build();
    }
}
