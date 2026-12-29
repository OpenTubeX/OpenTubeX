package org.opentubex.app;

import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

import java.io.IOException;
import java.io.InterruptedIOException;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;

import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.X509TrustManager;

import okhttp3.Call;
import okhttp3.Connection;
import okhttp3.Interceptor;
import okhttp3.CookieJar;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Protocol;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;
import okhttp3.internal.http2.ErrorCode;
import okhttp3.internal.http2.StreamResetException;

/**
 * Pooled HTTP/2 native HTTP plugin with cancellation. Shares stateless OkHttp3
 * connections across YouTube API requests (/visitor_id, /player, /next, /watch)
 * instead of opening a fresh HTTP/1.1 HttpURLConnection per request, and closes
 * superseded requests immediately via {@link Call#cancel()}.
 */
@CapacitorPlugin(name = "AndroidHttp")
public class AndroidHttpPlugin extends Plugin {
    private static final int DEFAULT_TIMEOUT_MS = 30_000;

    // Shared stateless client (no cookies, no cache) reusing OkHttp's HTTP/2
    // connection pool and proxy authenticator across concurrent API calls.
    private static final OkHttpClient BASE_CLIENT = new OkHttpClient.Builder()
        .cookieJar(CookieJar.NO_COOKIES)
        .cache(null)
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(DEFAULT_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        .readTimeout(DEFAULT_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        .proxyAuthenticator(AndroidProxy.proxyAuthenticator())
        .addNetworkInterceptor(AndroidHttpPlugin::sendMutationsOnce)
        .eventListener(OkHttpCancellation.LISTENER)
        .build();
    private static volatile OkHttpClient apiClient = BASE_CLIENT;

    /**
     * Makes API requests trust a test server's own certificate, or trust the
     * system's certificates again when both are null. For instrumentation tests.
     */
    static void trustForTests(SSLSocketFactory socketFactory, X509TrustManager trustManager) {
        apiClient = socketFactory == null ? BASE_CLIENT : BASE_CLIENT.newBuilder()
            .sslSocketFactory(socketFactory, trustManager)
            .build();
    }

    /** Whether a mutating request reached the server, and how that attempt ended. */
    private static final class SendState {
        boolean sent;
        int lastStatus;
        IOException failure;
    }

    /**
     * OkHttp sends a request again after a dropped connection or a 503 with
     * Retry-After: 0, which can repeat a mutation such as a sync push. Only
     * the relay's proxy challenge and a refused HTTP/2 stream may send one
     * again, as neither reached the server. The renderer retries what is safe
     * to retry.
     */
    private static Response sendMutationsOnce(Interceptor.Chain chain) throws IOException {
        // A redirect to a GET, such as after a 303, sends nothing again
        String method = chain.request().method();
        SendState state = "GET".equals(method) || "HEAD".equals(method) ? null : chain.request().tag(SendState.class);
        if (state != null) {
            // A proxy challenge or a refused HTTP/2 stream never reached the server
            boolean neverProcessed = state.lastStatus == 407 || (state.failure instanceof StreamResetException
                && ((StreamResetException) state.failure).errorCode == ErrorCode.REFUSED_STREAM);
            if (state.sent && !neverProcessed) {
                // Report how the first attempt failed, such as a dropped pooled
                // connection, so the renderer can retry the requests that are safe to
                if (state.failure != null) throw state.failure;
                throw new IOException("Not sending a request again that may have reached the server");
            }
            if (closeDropped(chain.connection())) {
                // Fails before anything is sent, so OkHttp goes on with another connection
                return chain.proceed(chain.request());
            }
            state.sent = true;
            state.lastStatus = 0;
            state.failure = null;
        }
        Response response;
        try {
            response = chain.proceed(chain.request());
        } catch (IOException error) {
            if (state != null) state.failure = error;
            throw error;
        }
        if (state != null) state.lastStatus = response.code();
        return response;
    }

    /**
     * Closes a pooled HTTP/1.1 connection that the server ended meanwhile. OkHttp only
     * looks for that after ten seconds, but servers such as the sync server's end idle
     * connections after five, and a request on one fails without reaching the server.
     */
    private static boolean closeDropped(Connection connection) throws IOException {
        if (connection == null || connection.protocol() != Protocol.HTTP_1_1) return false;
        Socket socket = connection.socket();
        int timeout = socket.getSoTimeout();
        try {
            socket.setSoTimeout(1);
            // Nothing is due between requests, so anything but a timeout ends the connection.
            socket.getInputStream().read();
        } catch (SocketTimeoutException open) {
            socket.setSoTimeout(timeout);
            return false;
        } catch (IOException dropped) {
            // Closed below
        }
        socket.close();
        return true;
    }

    private final Map<String, RequestOptions> activeRequests = new ConcurrentHashMap<>();
    private final ExecutorService executor = Executors.newCachedThreadPool();

    @PluginMethod
    public void request(PluginCall call) {
        String requestId = call.getString("requestId");
        RequestOptions options;
        try {
            options = new RequestOptions(call.getData());
        } catch (JSONException error) {
            call.reject(error.getLocalizedMessage(), error.getClass().getSimpleName(), error);
            return;
        }
        if (requestId == null || activeRequests.putIfAbsent(requestId, options) != null) {
            call.reject("Invalid request ID");
            return;
        }
        try {
            executor.execute(() -> {
                try {
                    if (options.isAborted()) throw new InterruptedIOException("Request aborted");
                    call.resolve(executeRequest(options));
                } catch (Exception error) {
                    call.reject(error.getLocalizedMessage(), error.getClass().getSimpleName(), error);
                } finally {
                    activeRequests.remove(requestId, options);
                }
            });
        } catch (RejectedExecutionException error) {
            activeRequests.remove(requestId, options);
            call.reject("Failed to execute request - Http Plugin was shutdown");
        }
    }

    static JSObject executeRequest(RequestOptions options) throws IOException {
        String url = options.getString("url");
        if (url == null || url.isEmpty()) {
            throw new IllegalArgumentException("Missing request URL");
        }
        String method = options.getString("method", "GET").toUpperCase(Locale.ROOT);
        boolean disableRedirects = options.optBoolean("disableRedirects", false);
        int connectTimeout = options.optInt("connectTimeout", DEFAULT_TIMEOUT_MS);
        int readTimeout = options.optInt("readTimeout", DEFAULT_TIMEOUT_MS);
        String responseType = options.getString("responseType", "text");

        Request.Builder requestBuilder = new Request.Builder().url(url);
        String contentTypeHeader = null;
        JSObject headersObj = options.getJSObject("headers");
        if (headersObj != null) {
            Iterator<String> keys = headersObj.keys();
            while (keys.hasNext()) {
                String name = keys.next();
                String value = headersObj.optString(name, null);
                if (value == null) continue;
                if ("content-type".equalsIgnoreCase(name)) {
                    contentTypeHeader = value;
                }
                // An invalid header, such as a pasted token with a line break,
                // fails the request instead of sending it without the header.
                requestBuilder.header(name, value);
            }
        }

        RequestBody body = null;
        Object rawData = options.opt("data");
        if (rawData != null && rawData != org.json.JSONObject.NULL) {
            byte[] payload = rawData.toString().getBytes(StandardCharsets.UTF_8);
            MediaType mediaType = contentTypeHeader != null ? MediaType.parse(contentTypeHeader) : null;
            body = RequestBody.create(payload, mediaType);
        } else if ("POST".equals(method) || "PUT".equals(method) || "PATCH".equals(method)
                || "PROPPATCH".equals(method) || "REPORT".equals(method)) {
            MediaType mediaType = contentTypeHeader != null ? MediaType.parse(contentTypeHeader) : null;
            body = RequestBody.create(new byte[0], mediaType);
        }
        requestBuilder.method(method, body);
        if (!"GET".equals(method) && !"HEAD".equals(method)) {
            requestBuilder.tag(SendState.class, new SendState());
        }

        OkHttpClient client = apiClient;
        if (!disableRedirects || connectTimeout != DEFAULT_TIMEOUT_MS || readTimeout != DEFAULT_TIMEOUT_MS) {
            client = client.newBuilder()
                .followRedirects(!disableRedirects)
                .followSslRedirects(!disableRedirects)
                .connectTimeout(connectTimeout, TimeUnit.MILLISECONDS)
                .readTimeout(readTimeout, TimeUnit.MILLISECONDS)
                .build();
        }

        Call okCall = client.newCall(requestBuilder.build());
        options.attach(okCall::cancel);

        try (Response response = okCall.execute()) {
            JSObject responseHeaders = new JSObject();
            for (Map.Entry<String, String> entry : AndroidHttpUtils.flattenHeaders(response.headers().toMultimap()).entrySet()) {
                responseHeaders.put(entry.getKey(), entry.getValue());
            }

            Object responseData = "";
            ResponseBody responseBody = response.body();
            if (responseBody != null) {
                if ("arraybuffer".equalsIgnoreCase(responseType) || "blob".equalsIgnoreCase(responseType)) {
                    responseData = Base64.encodeToString(responseBody.bytes(), Base64.NO_WRAP);
                } else {
                    responseData = responseBody.string();
                }
            }

            JSObject result = new JSObject();
            result.put("status", response.code());
            result.put("url", response.request().url().toString());
            result.put("headers", responseHeaders);
            result.put("data", responseData);
            return result;
        }
    }

    @PluginMethod
    public void abort(PluginCall call) {
        String requestId = call.getString("requestId");
        // The request stays tracked until its worker finishes, because an
        // abort can arrive before the call is created.
        RequestOptions request = requestId == null ? null : activeRequests.get(requestId);
        Runnable disconnect = request == null ? null : request.abort();
        if (disconnect != null) {
            try {
                executor.execute(disconnect);
            } catch (RejectedExecutionException shutdown) {
                // handleOnDestroy disconnects every active request
            }
        }
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        executor.shutdownNow();
        for (RequestOptions request : activeRequests.values()) {
            Runnable disconnect = request.abort();
            if (disconnect != null) disconnect.run();
        }
        activeRequests.clear();
        super.handleOnDestroy();
    }

    /**
     * Request options that cancel the call attached to them once aborted, and
     * fail requests aborted before attachment.
     */
    static final class RequestOptions extends JSObject {
        private boolean aborted;
        private Runnable disconnect;

        RequestOptions(JSObject options) throws JSONException {
            super(options.toString());
        }

        synchronized void attach(Runnable disconnect) {
            if (aborted) throw new CancellationException("Request aborted");
            this.disconnect = disconnect;
        }

        /** Returns the cancel hook of the attached request, if any, for the caller to run. */
        synchronized Runnable abort() {
            aborted = true;
            return disconnect;
        }

        synchronized boolean isAborted() {
            return aborted;
        }
    }
}
