package org.opentubex.app;

import com.getcapacitor.JSObject;

import java.io.IOException;

import okhttp3.HttpUrl;
import okhttp3.Interceptor;
import okhttp3.Request;
import okhttp3.Response;

/** Private-instance credentials stay on upstream requests in their original scope. */
final class DlnaAuthorization {
    private final HttpUrl instance;
    private final String path;
    private final String value;

    DlnaAuthorization(JSObject options) {
        instance = HttpUrl.parse(options.getString("url", ""));
        value = options.getString("value", "");
        if (instance == null || !instance.username().isEmpty() || !instance.password().isEmpty() ||
            value.isEmpty() || value.length() > 4096 || value.contains("\r") || value.contains("\n")) {
            throw new IllegalArgumentException("Invalid DLNA authorization");
        }
        path = instance.encodedPath().replaceAll("/+$", "");
    }

    boolean contains(HttpUrl url) {
        return instance.scheme().equals(url.scheme()) && instance.host().equals(url.host()) &&
            instance.port() == url.port() && (url.encodedPath().equals(path) || url.encodedPath().startsWith(path + "/"));
    }

    private void apply(Request.Builder request, HttpUrl source, HttpUrl destination) {
        if (contains(source) && contains(destination)) request.header("Authorization", value);
    }

    /**
     * Sends a relayed request with only the credentials its current address may get,
     * also after a redirect.
     * @param source the address the renderer registered, or {@code null} to send no credentials
     * @param authorization {@code null} without a private instance
     */
    static Response proceed(Interceptor.Chain chain, HttpUrl source, DlnaAuthorization authorization) throws IOException {
        HttpUrl destination = chain.request().url();
        Request.Builder request = chain.request().newBuilder();
        for (String name : new String[]{"Cookie", "Authorization", "Origin", "Referer"}) request.removeHeader(name);
        if (source != null) {
            var headers = ExternalStreamRequestRegistry.shared().headersForRedirect(source.url(), destination.url());
            if (headers != null) headers.forEach(request::header);
            if (authorization != null) authorization.apply(request, source, destination);
        }
        return chain.proceed(request.build());
    }
}
