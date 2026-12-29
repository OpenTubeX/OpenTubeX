package org.opentubex.app;

import android.annotation.SuppressLint;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.HttpAuthHandler;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.Map;
import java.util.Objects;
import java.util.function.Consumer;

@CapacitorPlugin(name = "PoToken")
public class PoTokenPlugin extends Plugin {
    private static final long GENERATE_TIMEOUT_MS = 30_000;
    /** BotGuard returns a longer token when it doesn't trust the attestation. */
    static final int MAX_ATTESTED_PO_TOKEN_LENGTH = 120;
    private static final Pattern EXPORT_PATTERN = Pattern.compile("export\\{(\\w+) as default\\};");
    private static final String INLINE_EXPORT = "export default ";
    private final SerialTaskQueue requestQueue = new SerialTaskQueue();
    private final Handler handler = new Handler(Looper.getMainLooper());

    /**
     * The view holding the current BotGuard attestation. A full BotGuard run
     * takes a second or more, while minting from an attestation takes
     * milliseconds, so later videos mint from it until it expires.
     */
    private WebView attestationView;
    private ProxyConfiguration attestationProxy;
    private long attestationExpiresAt;
    private Runnable expireAttestation;

    /** The view whose script result the current request waits for. */
    private WebView pendingView;
    private Result pendingResult;
    private final Runnable pendingTimeout = () -> settle(pendingView, null, 0, "PO token generation timed out");

    private interface Result {
        void resolve(String token, double validForSecs);
        void reject(String message);
    }

    static boolean isAttested(String token) {
        return token.length() <= MAX_ATTESTED_PO_TOKEN_LENGTH;
    }

    /** Whether later tokens can be minted from an attestation made on this route. */
    static boolean canMintFrom(long expiresAt, ProxyConfiguration attestedProxy, ProxyConfiguration currentProxy, long now) {
        return now < expiresAt && Objects.equals(attestedProxy, currentProxy);
    }

    /**
     * When to discard a new attestation, or 0 if it can't mint later tokens:
     * every token from an untrusted attestation is pending attestation too.
     */
    static long attestationExpiry(String token, long startedAt, double validForSecs, long now) {
        long expiresAt = startedAt + (long) (validForSecs * 1000);
        return isAttested(token) && expiresAt > now ? expiresAt : 0;
    }

    @PluginMethod
    public void generate(PluginCall call) {
        String videoId = call.getString("videoId");
        String sessionContext = call.getString("sessionContext");
        String initialAttestationData = call.getString("initialAttestationData");
        String ytConfig = call.getString("ytConfig");

        if (videoId == null || sessionContext == null || initialAttestationData == null || ytConfig == null) {
            call.reject("Missing PO token parameters");
            return;
        }

        getActivity().runOnUiThread(() -> requestQueue.enqueue(() -> {
            discardUnusableAttestation();
            if (attestationView == null) {
                attest(call, videoId, sessionContext, initialAttestationData, ytConfig);
                return;
            }
            mintFromAttestation(
                videoId,
                token -> resolveCall(call, token),
                () -> attest(call, videoId, sessionContext, initialAttestationData, ytConfig)
            );
        }));
    }

    /**
     * Mints a token from the current attestation without running BotGuard.
     * Resolves without a token when there is no usable, attested BotGuard run.
     */
    @PluginMethod
    public void mint(PluginCall call) {
        String videoId = call.getString("videoId");
        if (videoId == null) {
            call.reject("Missing PO token parameters");
            return;
        }

        getActivity().runOnUiThread(() -> requestQueue.enqueue(() -> {
            discardUnusableAttestation();
            if (attestationView == null) {
                resolveCall(call, null);
                return;
            }
            mintFromAttestation(
                videoId,
                token -> resolveCall(call, isAttested(token) ? token : null),
                () -> resolveCall(call, null)
            );
        }));
    }

    @Override
    protected void handleOnDestroy() {
        handler.removeCallbacks(pendingTimeout);
        if (pendingView != null && pendingView != attestationView) destroyView(pendingView);
        pendingView = null;
        pendingResult = null;
        discardAttestation();
        super.handleOnDestroy();
    }

    private void discardUnusableAttestation() {
        if (attestationView != null && !canMintFrom(
            attestationExpiresAt,
            attestationProxy,
            AndroidProxy.configuration(),
            System.currentTimeMillis()
        )) {
            discardAttestation();
        }
    }

    /** Discards the attestation when it fails or mints a token pending attestation. */
    private void mintFromAttestation(String videoId, Consumer<String> onToken, Runnable onFailure) {
        WebView view = attestationView;
        await(view, new Result() {
            @Override
            public void resolve(String token, double validForSecs) {
                if (!isAttested(token)) discardAttestation();
                onToken.accept(token);
            }

            @Override
            public void reject(String message) {
                discardAttestation();
                onFailure.run();
            }
        });
        view.evaluateJavascript(
            "window.ftMintPoToken(" + JSONObject.quote(videoId) + ")" +
                ".then(token=>OpenTubeXPoToken.resolve(token,0))" +
                ".catch(error=>OpenTubeXPoToken.reject(String(error)))",
            null
        );
    }

    private void attest(
        PluginCall call,
        String videoId,
        String sessionContext,
        String initialAttestationData,
        String ytConfig
    ) {
        String script;
        WebView view;
        try {
            script = createBotGuardScript(videoId, sessionContext, initialAttestationData, ytConfig);
            view = createBotGuardView();
        } catch (IOException | JSONException | RuntimeException exception) {
            call.reject("Failed to prepare PO token generation", exception);
            requestQueue.complete();
            return;
        }

        // The attestation's lifetime starts during this run, so count it from before
        long startedAt = System.currentTimeMillis();
        ProxyConfiguration proxy = AndroidProxy.configuration();
        await(view, new Result() {
            @Override
            public void resolve(String token, double validForSecs) {
                long now = System.currentTimeMillis();
                long expiresAt = attestationExpiry(token, startedAt, validForSecs, now);
                if (expiresAt > 0) {
                    attestationView = view;
                    attestationProxy = proxy;
                    attestationExpiresAt = expiresAt;
                    // Release the view once it expires, even if no other video needs a token
                    expireAttestation = () -> requestQueue.enqueue(() -> {
                        if (attestationView == view) discardAttestation();
                        requestQueue.complete();
                    });
                    handler.postDelayed(expireAttestation, expiresAt - now);
                } else {
                    destroyView(view);
                }
                resolveCall(call, token);
            }

            @Override
            public void reject(String message) {
                destroyView(view);
                call.reject(message);
                requestQueue.complete();
            }
        });

        try {
            String document = "<!doctype html><html><head><meta charset=\"UTF-8\"></head><body>" +
                "<script>" + script +
                ".then(token=>OpenTubeXPoToken.resolve(token,window.ftPoTokenValidForSecs||0))" +
                ".catch(error=>OpenTubeXPoToken.reject(String(error)))" +
                "</script></body></html>";
            view.loadDataWithBaseURL("https://www.youtube.com/", document, "text/html", "UTF-8", null);
        } catch (RuntimeException exception) {
            settle(view, null, 0, "Failed to prepare PO token generation: " + exception.getMessage());
        }
    }

    private void resolveCall(PluginCall call, String token) {
        JSObject result = new JSObject();
        result.put("token", token);
        try {
            call.resolve(result);
        } finally {
            requestQueue.complete();
        }
    }

    private void await(WebView view, Result result) {
        pendingView = view;
        pendingResult = result;
        handler.postDelayed(pendingTimeout, GENERATE_TIMEOUT_MS);
    }

    /** Ignores late results from a view the current request no longer waits for. */
    private void settle(WebView view, String token, double validForSecs, String error) {
        if (pendingResult == null || view != pendingView) return;
        Result result = pendingResult;
        pendingView = null;
        pendingResult = null;
        handler.removeCallbacks(pendingTimeout);
        if (error == null && (token == null || token.isEmpty())) error = "BotGuard returned no PO token";
        if (error == null) {
            result.resolve(token, validForSecs);
        } else {
            result.reject(error);
        }
    }

    private void releaseEnded(WebView view) {
        settle(view, null, 0, "The process of the PO token view ended");
        if (view == attestationView) discardAttestation();
    }

    private void discardAttestation() {
        if (expireAttestation != null) handler.removeCallbacks(expireAttestation);
        expireAttestation = null;
        if (attestationView == null) return;
        WebView view = attestationView;
        attestationView = null;
        attestationProxy = null;
        destroyView(view);
    }

    private static void destroyView(WebView view) {
        view.stopLoading();
        view.removeJavascriptInterface("OpenTubeXPoToken");
        view.destroy();
    }

    private String createBotGuardScript(
        String videoId,
        String sessionContext,
        String initialAttestationData,
        String ytConfig
    ) throws IOException, JSONException {
        String script;
        try (InputStream input = getContext().getAssets().open(BuildConfig.WEB_ASSETS + "/botGuardScript.js")) {
            script = new String(YtDlpFiles.read(input, 1024 * 1024), StandardCharsets.UTF_8);
        }

        return toBotGuardCall(script, String.join(",",
            JSONObject.quote(videoId),
            new JSONObject(sessionContext).toString(),
            new JSONObject(initialAttestationData).toString(),
            new JSONObject(ytConfig).toString()
        ));
    }

    /**
     * Turns the bundled BotGuard module into a script that calls its default
     * export. Rspack emits the export inline or as {@code export{name as default};}.
     */
    static String toBotGuardCall(String script, String arguments) throws IOException {
        Matcher exportMatcher = EXPORT_PATTERN.matcher(script);
        if (exportMatcher.find()) {
            return exportMatcher.replaceFirst(Matcher.quoteReplacement(";" + exportMatcher.group(1) + "(" + arguments + ")"));
        }
        if (!script.contains(INLINE_EXPORT)) {
            throw new IOException("BotGuard entry point was not found");
        }
        return script.replaceFirst(Pattern.quote(INLINE_EXPORT), "const ftBotGuardScript=") +
            ";ftBotGuardScript(" + arguments + ")";
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private WebView createBotGuardView() {
        WebView view = new WebView(getContext());
        try {
            AndroidProxy.protectWebView(view);
            WebSettings settings = view.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            view.addJavascriptInterface(new Object() {
                @JavascriptInterface
                public void resolve(String token, double validForSecs) {
                    handler.post(() -> settle(view, token, validForSecs, null));
                }

                @JavascriptInterface
                public void reject(String message) {
                    handler.post(() -> settle(view, null, 0, String.valueOf(message)));
                }
            }, "OpenTubeXPoToken");
            view.setWebViewClient(new BotGuardWebViewClient() {
                /**
                 * All WebViews of the app share one renderer. Android ends the
                 * app when one of them does not handle that it ended.
                 */
                @Override
                public boolean onRenderProcessGone(WebView ended, RenderProcessGoneDetail detail) {
                    // The view still runs this client, so release it afterwards
                    handler.post(() -> releaseEnded(ended));
                    return true;
                }
            });
            return view;
        } catch (RuntimeException exception) {
            view.destroy();
            throw exception;
        }
    }

    private static class BotGuardWebViewClient extends WebViewClient {
    @Override
    public void onReceivedHttpAuthRequest(WebView view, HttpAuthHandler handler, String host, String realm) {
        if (!AndroidProxy.answerProxyChallenge(handler, host, realm)) super.onReceivedHttpAuthRequest(view, handler, host, realm);
    }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            String method = request.getMethod();

            if ("data".equals(uri.getScheme())) {
                return super.shouldInterceptRequest(view, request);
            }

            if (
                "POST".equals(method) &&
                "www.youtube.com".equals(uri.getHost()) &&
                ("/youtubei/v1/att/get".equals(uri.getPath()) ||
                    "/api/jnn/v1/GenerateIT".equals(uri.getPath()))
            ) {
                return super.shouldInterceptRequest(view, request);
            }

            if (
                "GET".equals(method) &&
                "https".equals(uri.getScheme()) &&
                "www.google.com".equals(uri.getHost()) &&
                uri.getPath() != null &&
                uri.getPath().startsWith("/js/")
            ) {
                return loadGoogleInterpreter(request);
            }

            return new WebResourceResponse(
                "text/plain",
                "UTF-8",
                403,
                "Forbidden",
                java.util.Collections.emptyMap(),
                new ByteArrayInputStream(new byte[0])
            );
        }

        private WebResourceResponse loadGoogleInterpreter(WebResourceRequest request) {
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) AndroidProxy.openConnection(new URL(request.getUrl().toString()));
                connection.setRequestMethod("GET");
                connection.setConnectTimeout(15_000);
                connection.setReadTimeout(15_000);
                for (java.util.Map.Entry<String, String> header : request.getRequestHeaders().entrySet()) {
                    connection.setRequestProperty(header.getKey(), header.getValue());
                }
                connection.setRequestProperty("Referer", "https://www.google.com/");
                connection.setRequestProperty("Origin", "https://www.google.com");
                connection.setRequestProperty("Sec-Fetch-Dest", "script");
                connection.setRequestProperty("Sec-Fetch-Site", "cross-site");
                connection.setRequestProperty("Accept-Language", "*");

                int status = connection.getResponseCode();
                InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
                if (stream == null) stream = new ByteArrayInputStream(new byte[0]);

                Map<String, String> headers = AndroidHttpUtils.flattenHeaders(
                    connection.getHeaderFields()
                );
                headers.put("Access-Control-Allow-Origin", "*");

                return new WebResourceResponse(
                    AndroidHttpUtils.mimeType(
                        connection.getContentType(),
                        "application/javascript"
                    ),
                    null,
                    status,
                    connection.getResponseMessage() == null ? "" : connection.getResponseMessage(),
                    headers,
                    AndroidHttpUtils.onClose(stream, connection::disconnect)
                );
            } catch (IOException exception) {
                if (connection != null) connection.disconnect();
                return new WebResourceResponse(
                    "text/plain",
                    "UTF-8",
                    new ByteArrayInputStream(new byte[0])
                );
            }
        }
    }

}
