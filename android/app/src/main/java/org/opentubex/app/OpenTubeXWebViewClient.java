package org.opentubex.app;

import android.net.Uri;
import android.webkit.HttpAuthHandler;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import okhttp3.Call;
import okhttp3.Request;
import okhttp3.Response;

public class OpenTubeXWebViewClient extends BridgeWebViewClient {
    private static final Pattern CONTENT_RANGE = Pattern.compile("bytes ([0-9]+)-([0-9]+)/", Pattern.CASE_INSENSITIVE);
    /** The only form that media elements request */
    private static final Pattern FILE_RANGE = Pattern.compile("bytes=([0-9]{1,18})-([0-9]{0,18})");
    /** Read by SabrSchemePlugin.js */
    static final String SABR_CONNECTION_FAILED_HEADER = "X-OpenTubeX-Connection-Failed";
    private final SabrRequestRegistry sabrRequests;
    private final ExternalStreamRequestRegistry externalStreams;
    private final android.content.Context appContext;
    private okhttp3.OkHttpClient externalStreamClient;

    public OpenTubeXWebViewClient(Bridge bridge) {
        super(bridge);
        sabrRequests = SabrRequestRegistry.shared();
        externalStreams = ExternalStreamRequestRegistry.shared();
        appContext = bridge.getContext().getApplicationContext();
    }

    private synchronized okhttp3.OkHttpClient externalStreamClient() {
        if (externalStreamClient == null) {
            okhttp3.OkHttpClient.Builder builder = ExternalStreamRedirects.client().newBuilder();
            // Lite builds omit the Rumble HTTP helper along with yt-dlp.
            if (BuildConfig.BUNDLES_YT_DLP) builder.addInterceptor(new RumbleManifestTransport(appContext));
            externalStreamClient = builder.build();
        }
        return externalStreamClient;
    }

    @Override
    public void onReceivedHttpAuthRequest(WebView view, HttpAuthHandler handler, String host, String realm) {
        if (!AndroidProxy.answerProxyChallenge(handler, host, realm)) super.onReceivedHttpAuthRequest(view, handler, host, realm);
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        URL url;
        try {
            url = new URL(request.getUrl().toString());
        } catch (Exception exception) {
            return super.shouldInterceptRequest(view, request);
        }

        if (url.getPath().startsWith("/_opentubex_sabr/")) {
            return interceptSabrRequest(url, request);
        }

        Map<String, String> streamHeaders = externalStreams.headersFor(url);
        String host = url.getHost();
        boolean googleVideo = "https".equals(url.getProtocol()) &&
            ("googlevideo.com".equals(host) || host.endsWith(".googlevideo.com"));
        if (!googleVideo && streamHeaders == null) {
            return withFileRange(url, request, super.shouldInterceptRequest(view, request));
        }

        if ("OPTIONS".equals(request.getMethod())) {
            return emptyResponse(204, "No Content", corsHeaders());
        }

        if (!"GET".equals(request.getMethod()) && !"HEAD".equals(request.getMethod())) {
            return super.shouldInterceptRequest(view, request);
        }
        if (streamHeaders != null) {
            return interceptExternalStream(request, streamHeaders,
                externalStreams.isHttpStoryboardUrl(url) || externalStreams.isTwitchVodPath(url));
        }

        Response response;
        try {
            response = GoogleVideoHttp.mediaClient().newCall(GoogleVideoHttp.request(
                url.toString(), request.getMethod(), request.getRequestHeaders(), null)).execute();
        } catch (IOException exception) {
            return super.shouldInterceptRequest(view, request);
        }
        return mediaResponse(request, response);
    }

    /**
     * Capacitor answers a range with everything from its start, and takes a file's
     * size from available(), which overflows past 2 GB, so larger files would neither
     * play nor seek. It has checked the access already.
     */
    private WebResourceResponse withFileRange(URL url, WebResourceRequest request, WebResourceResponse response) {
        try {
            if (response == null || response.getStatusCode() != HttpURLConnection.HTTP_PARTIAL) return response;
            long size = localFileSize(url);
            Matcher range = FILE_RANGE.matcher(String.valueOf(headerValue(request.getRequestHeaders(), "Range")));
            if (size <= 0 || !range.matches()) return response;
            boolean open = range.group(2).isEmpty();
            if (open && size <= Integer.MAX_VALUE) return response;
            long end = open ? size : Math.min(size, Long.parseLong(range.group(2)) + 1);
            Map<String, String> headers = new HashMap<>(response.getResponseHeaders());
            headers.put("Content-Range", "bytes " + range.group(1) + "-" + (end - 1) + "/" + size);
            response.setResponseHeaders(headers);
            response.setData(AndroidHttpUtils.fileStreamUntil(response.getData(), end));
        } catch (IOException | RuntimeException error) {
            android.util.Log.w("OpenTubeX", "Unable to read the size of a local file", error);
        }
        return response;
    }

    private long localFileSize(URL url) throws IOException {
        if (url.getPath().startsWith(Bridge.CAPACITOR_FILE_START)) {
            return new java.io.File(Uri.decode(url.getPath()).substring(Bridge.CAPACITOR_FILE_START.length())).length();
        }
        if (!url.getPath().startsWith(Bridge.CAPACITOR_CONTENT_START)) return -1;
        Uri content = Uri.parse("content:/" + url.getPath().substring(Bridge.CAPACITOR_CONTENT_START.length()));
        try (var descriptor = appContext.getContentResolver().openFileDescriptor(content, "r")) {
            return descriptor == null ? -1 : descriptor.getStatSize();
        }
    }

    private WebResourceResponse interceptExternalStream(WebResourceRequest webRequest,
                                                         Map<String, String> streamHeaders,
                                                         boolean stripCookies) {
        Request.Builder builder = new Request.Builder().url(webRequest.getUrl().toString())
            .method(webRequest.getMethod(), null);
        for (Map.Entry<String, String> header : webRequest.getRequestHeaders().entrySet()) {
            if (stripCookies && "cookie".equalsIgnoreCase(header.getKey())) continue;
            builder.header(header.getKey(), header.getValue());
        }
        for (Map.Entry<String, String> header : streamHeaders.entrySet()) {
            builder.header(header.getKey(), header.getValue());
        }

        try {
            Response response = ExternalStreamRedirects.fetchForWebView(builder.build(), externalStreamClient());
            return mediaResponse(webRequest, response);
        } catch (IOException error) {
            return errorResponse(502, "Bad Gateway");
        }
    }

    /**
     * Hands an OkHttp response to the WebView. Closing its stream closes the
     * response, which returns its connection to the pool.
     */
    private static WebResourceResponse mediaResponse(WebResourceRequest request, Response response) {
        return mediaResponse(
            request,
            AndroidHttpUtils.mimeType(response.header("Content-Type"), "application/octet-stream"),
            response.code(),
            reasonPhrase(response),
            AndroidHttpUtils.flattenHeaders(response.headers().toMultimap()),
            response.body().byteStream()
        );
    }

    /** HTTP/2 has no reason phrases, which WebResourceResponse requires. */
    private static String reasonPhrase(Response response) {
        String message = response.message();
        return message == null || message.isEmpty() ? "HTTP " + response.code() : message;
    }

    private WebResourceResponse interceptSabrRequest(
        URL proxyUrl,
        WebResourceRequest webRequest
    ) {
        String requestId = SabrRequestRegistry.requestIdFromProxyUrl(proxyUrl);
        if (requestId == null) {
            return errorResponse(404, "Not Found");
        }
        if (!"GET".equals(webRequest.getMethod())) {
            return errorResponse(405, "Method Not Allowed");
        }

        SabrRequestRegistry.PreparedRequest request = sabrRequests.consume(requestId);
        if (request == null) {
            return errorResponse(404, "Not Found");
        }

        Call call = GoogleVideoHttp.sabrClient().newCall(GoogleVideoHttp.request(
            request.url.toString(), "POST", request.headers, request.body));
        if (!sabrRequests.activate(request, call)) {
            return errorResponse(410, "Gone");
        }
        try {
            Response response = call.execute();
            int statusCode = response.code();
            if (isRedirect(statusCode)) {
                response.close();
                sabrRequests.complete(request);
                return errorResponse(502, "Bad Gateway");
            }
            return new WebResourceResponse(
                AndroidHttpUtils.mimeType(response.header("Content-Type"), "application/vnd.yt-ump"),
                null,
                statusCode,
                reasonPhrase(response),
                AndroidHttpUtils.flattenHeaders(response.headers().toMultimap()),
                AndroidHttpUtils.onClose(response.body().byteStream(), () -> sabrRequests.complete(request))
            );
        } catch (IOException exception) {
            sabrRequests.complete(request);
            // Fetch cannot fail an intercepted request, so tell the renderer
            // that YouTube did not answer, unlike its own 502 responses.
            return emptyResponse(502, "Bad Gateway", Map.of("Cache-Control", "no-store", SABR_CONNECTION_FAILED_HEADER, "1"));
        }
    }

    static WebResourceResponse mediaResponse(WebResourceRequest request, String mimeType,
                                             int statusCode, String responseMessage,
                                             Map<String, String> headers, InputStream stream) {
        if (isRedirect(statusCode)) {
            try { stream.close(); } catch (IOException ignored) { /* Already failed. */ }
            return errorResponse(502, "Bad Gateway");
        }
        // WebView adds Content-Type from WebResourceResponse's MIME type.
        // Supplying it again produces an invalid "video/mp4, video/mp4".
        removeHeader(headers, "Content-Type");
        for (Map.Entry<String, String> header : corsHeaders().entrySet()) {
            removeHeader(headers, header.getKey());
            headers.put(header.getKey(), header.getValue());
        }
        if (statusCode == HttpURLConnection.HTTP_PARTIAL && headerValue(request.getRequestHeaders(), "Range") == null) {
            // Keep Shaka's query-ranged responses opaque. Native media needs
            // the original range headers to load and seek.
            statusCode = HttpURLConnection.HTTP_OK;
            responseMessage = "OK";
            removeHeader(headers, "Accept-Ranges");
            removeHeader(headers, "Content-Length");
            removeHeader(headers, "Content-Range");
        }
        if (statusCode == HttpURLConnection.HTTP_PARTIAL) {
            String contentRange = headerValue(headers, "Content-Range");
            Matcher range = CONTENT_RANGE.matcher(contentRange == null ? "" : contentRange);
            if (range.find()) {
                try {
                    stream = AndroidHttpUtils.alreadyRangedStream(stream,
                        Long.parseLong(range.group(1)), Long.parseLong(range.group(2)));
                } catch (NumberFormatException ignored) { /* Invalid upstream range. */ }
            }
        }
        return new WebResourceResponse(mimeType, null, statusCode, responseMessage, headers, stream);
    }

    // WebResourceResponse rejects every 3xx code, including 304, by throwing.
    private static boolean isRedirect(int statusCode) {
        return statusCode >= 300 && statusCode < 400;
    }

    private static String headerValue(Map<String, String> headers, String name) {
        for (Map.Entry<String, String> header : headers.entrySet()) {
            if (name.equalsIgnoreCase(header.getKey())) return header.getValue();
        }
        return null;
    }

    private static WebResourceResponse errorResponse(int status, String reason) {
        return emptyResponse(status, reason, Map.of("Cache-Control", "no-store"));
    }

    private static WebResourceResponse emptyResponse(int status, String reason, Map<String, String> headers) {
        return new WebResourceResponse("text/plain", "UTF-8", status, reason, headers, new ByteArrayInputStream(new byte[0]));
    }

    private static Map<String, String> corsHeaders() {
        Map<String, String> headers = new HashMap<>();
        headers.put("Access-Control-Allow-Origin", "*");
        headers.put("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
        headers.put("Access-Control-Allow-Headers", "Range");
        // The live head headers locate the newest segment of an ongoing stream,
        // and the Icecast and Shoutcast ones tell internet radio from recordings
        headers.put("Access-Control-Expose-Headers",
            "Accept-Ranges, Content-Length, Content-Range, X-Head-Seqnum, X-Head-Time-Millis, " +
            "Icy-Br, Icy-Description, Icy-Genre, Icy-MetaInt, Icy-Name, Icy-Pub, Icy-Url, Ice-Audio-Info");
        return headers;
    }

    private static void removeHeader(Map<String, String> headers, String name) {
        headers.keySet().removeIf(key -> key.equalsIgnoreCase(name));
    }
}
