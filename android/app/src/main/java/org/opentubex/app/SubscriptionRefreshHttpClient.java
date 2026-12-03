package org.opentubex.app;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

final class SubscriptionRefreshHttpClient {
    private static final int TIMEOUT_MILLIS = 20_000;
    private static final int MAXIMUM_RESPONSE_BYTES = 8 * 1024 * 1024;

    private SubscriptionRefreshHttpClient() {}

    /** YouTube explained with an error alert why the channel is gone. */
    static final class ChannelUnavailableException extends IOException {
        ChannelUnavailableException() {
            super("Channel unavailable");
        }
    }

    @FunctionalInterface
    interface RequestFetcher {
        String fetch(JSONObject request, String type, String channelId) throws IOException, JSONException;
    }

    static JSONObject fetch(SubscriptionRefreshConfiguration.Feed feed, String channelId)
        throws IOException, JSONException {
        return fetch(feed, channelId, false);
    }

    /** @param withoutShorts the channel had no Shorts last time */
    static JSONObject fetch(SubscriptionRefreshConfiguration.Feed feed, String channelId, boolean withoutShorts)
        throws IOException, JSONException {
        return fetch(feed, channelId, resendingBrokenConnections(SubscriptionRefreshHttpClient::fetchRequest), withoutShorts);
    }

    /**
     * Background refresh requests only read, so one that lost its connection is
     * sent again. HttpURLConnection reuses kept-alive connections that the server
     * or the proxy relay already closed, and fails instead of retrying; each such
     * connection fails at once, so a second resend covers another one from the
     * pool. A timeout gets one resend, since each attempt waits a whole timeout.
     */
    static RequestFetcher resendingBrokenConnections(RequestFetcher fetcher) {
        return (request, type, channelId) -> {
            boolean timedOut = false;
            for (int attempt = 0; ; attempt++) {
                try {
                    return fetcher.fetch(request, type, channelId);
                } catch (IOException error) {
                    checkInterrupted();
                    timedOut |= error instanceof SocketTimeoutException;
                    if (attempt >= (timedOut ? 1 : 2) || !isBrokenConnection(error)) throw error;
                }
            }
        };
    }

    static boolean isBrokenConnection(IOException error) {
        // Includes a reset, an aborted or closed socket, a broken pipe, and a timeout.
        if (error instanceof SocketException || error instanceof SocketTimeoutException ||
            error instanceof EOFException || error.getCause() instanceof EOFException) return true;
        // TLS sockets report a reset or broken pipe as an SSLException.
        String message = error.getMessage();
        return message != null && message.toLowerCase(java.util.Locale.ROOT)
            .matches(".*(unexpected end of stream|connection reset|broken pipe).*");
    }

    static JSONObject fetch(SubscriptionRefreshConfiguration.Feed feed, String channelId, RequestFetcher fetcher)
        throws IOException, JSONException {
        return fetch(feed, channelId, fetcher, false);
    }

    static JSONObject fetch(
        SubscriptionRefreshConfiguration.Feed feed,
        String channelId,
        RequestFetcher fetcher,
        boolean withoutShorts
    ) throws IOException, JSONException {
        // Older installed configurations used Invidious only. They are replaced
        // by the settings snapshot when the updated app first opens.
        if (feed.requests == null) throw new IOException("Open the app to update background refresh settings");
        Exception lastError = null;
        // A Topic channel without a Videos tab has uploads only if its uploads playlist exists.
        boolean topicChannelWithoutVideosTab = false;
        for (JSONObject request : orderedRequests(feed, withoutShorts)) {
            checkInterrupted();
            try {
                String format = request.getString("format");
                String responseText = fetcher.fetch(request, feed.type, channelId);
                checkInterrupted();
                if (format.equals("rss")) {
                    if (!responseText.matches("(?s).*<feed[\\s>].*") || !responseText.contains("</feed>")) {
                        throw new IOException("Invalid subscription RSS response");
                    }
                    return new JSONObject().put("backgroundFormat", "rss").put("text", responseText);
                }
                JSONObject response = new JSONObject(responseText);
                if (response.has("error")) {
                    if (feed.type.equals("posts") && response.optString("error").equals("This channel hasn't posted yet")) {
                        return new JSONObject().put("comments", new org.json.JSONArray());
                    }
                    throw new IOException("Subscription API returned an error");
                }
                if (format.equals("local") || format.equals("localPlaylist")) {
                    if (format.equals("local") && channelHasNoFeed(response, feed.type, channelId)) return emptyFeed(feed.type);
                    if (format.equals("local") && hasErrorAlert(response)) throw new ChannelUnavailableException();
                    // YouTube translates "The playlist does not exist.", but not the alert's type
                    if (format.equals("localPlaylist") && topicChannelWithoutVideosTab && hasErrorAlert(response)) return emptyFeed(feed.type);
                    if (!hasSelectedContentTab(response.optJSONObject("contents"), format.equals("local") ? optionalTabPath(feed.type) : null) || hasErrorAlert(response)) {
                        throw new IOException("Channel unavailable");
                    }
                    JSONObject metadata = response.optJSONObject("metadata");
                    JSONObject channelMetadata = metadata == null ? null : metadata.optJSONObject("channelMetadataRenderer");
                    if (format.equals("local") && feed.type.equals("videos") && channelMetadata != null &&
                        !channelMetadata.optString("musicArtistName").isEmpty() && !hasSelectedVideosTab(response.opt("contents"))) {
                        topicChannelWithoutVideosTab = channelMetadata.optString("externalId").equals(channelId);
                        throw new IOException("Topic channel requires its uploads playlist");
                    }
                    JSONObject payload = new JSONObject().put("backgroundFormat", format).put("data", response);
                    // The app parses the response in the language it was requested in, which the settings may have changed since
                    String requestBody = request.optString("body");
                    JSONObject context = requestBody.isEmpty() ? null : new JSONObject(requestBody).optJSONObject("context");
                    String language = context == null || context.optJSONObject("client") == null ? "" : context.getJSONObject("client").optString("hl");
                    if (!language.isEmpty()) payload.put("language", language);
                    if (format.equals("local") && feed.type.equals("live")) {
                        JSONObject page = response;
                        for (int count = 0; ; count++) {
                            String token = emptyLiveContinuation(page);
                            if (token == null) break;
                            if (count >= 20 || Thread.currentThread().isInterrupted()) throw new IOException("Live feed continuation stopped");
                            JSONObject next = new JSONObject(request.toString());
                            JSONObject body = new JSONObject(request.getString("body"));
                            body.remove("browseId");
                            body.remove("params");
                            body.put("continuation", token);
                            next.put("body", body.toString());
                            page = new JSONObject(fetcher.fetch(next, feed.type, channelId));
                            checkInterrupted();
                            if (page.has("error")) throw new IOException("Live feed continuation failed");
                            payload.put("continuation", page);
                        }
                    }
                    return payload;
                }
                if (response.optJSONArray(feed.type.equals("posts") ? "comments" : "videos") == null) {
                    throw new IOException("Invalid subscription API response");
                }
                return response;
            } catch (IOException | JSONException error) {
                checkInterrupted();
                // Like foreground refreshes, other sources can't load a channel that YouTube reports as gone
                if (error instanceof ChannelUnavailableException) throw error;
                lastError = error;
                if (request.optString("format").equals("local") && optionalTabPath(feed.type) != null && "HTTP 404".equals(error.getMessage())) {
                    try {
                        checkInterrupted();
                        JSONObject channelRequest = new JSONObject(request.toString());
                        JSONObject body = new JSONObject(request.getString("body"));
                        body.remove("params");
                        channelRequest.put("body", body.toString());
                        JSONObject page = new JSONObject(fetcher.fetch(channelRequest, feed.type, channelId));
                        checkInterrupted();
                        if (channelHasNoFeed(page, feed.type, channelId)) return emptyFeed(feed.type);
                        if (hasErrorAlert(page)) throw new ChannelUnavailableException();
                    } catch (ChannelUnavailableException gone) {
                        throw gone;
                    } catch (IOException | JSONException ignored) {
                        checkInterrupted();
                        // An unverified channel is still a failure; try the next configured source.
                    }
                }
            }
        }
        throw new IOException("Background subscription requests failed", lastError);
    }

    /**
     * The RSS feed and playlist of a channel without Shorts are missing, so for a
     * channel that had none last time, its Shorts tab is asked first. They stay as
     * fallbacks, for example when the tab request fails during an outage. Each
     * backend's requests are reordered on their own, so the preferred backend is
     * still asked first. subscriptionBackgroundRequests.js orders them the same way.
     */
    private static List<JSONObject> orderedRequests(SubscriptionRefreshConfiguration.Feed feed, boolean withoutShorts)
        throws JSONException {
        java.util.Map<Boolean, List<JSONObject>> backends = new java.util.LinkedHashMap<>();
        java.util.Map<Boolean, List<JSONObject>> missingWithoutShorts = new java.util.HashMap<>();
        for (int index = 0; index < feed.requests.length(); index++) {
            JSONObject request = feed.requests.getJSONObject(index);
            String format = request.optString("format");
            boolean youTube = request.optString("url").startsWith("https://www.youtube.com/");
            boolean missing = withoutShorts && feed.type.equals("shorts") &&
                (format.equals("rss") || format.equals("localPlaylist"));
            backends.computeIfAbsent(youTube, key -> new ArrayList<>());
            (missing ? missingWithoutShorts.computeIfAbsent(youTube, key -> new ArrayList<>()) : backends.get(youTube)).add(request);
        }
        List<JSONObject> requests = new ArrayList<>();
        for (java.util.Map.Entry<Boolean, List<JSONObject>> backend : backends.entrySet()) {
            requests.addAll(backend.getValue());
            requests.addAll(missingWithoutShorts.getOrDefault(backend.getKey(), List.of()));
        }
        return requests;
    }

    /** Whether a fetched feed has no entries, as for a channel without the feed's tab. */
    static boolean hasNoEntries(JSONObject payload) {
        if (payload.has("backgroundFormat")) return false;
        org.json.JSONArray videos = payload.optJSONArray("videos");
        return videos != null && videos.length() == 0;
    }

    /** YouTube explains with an error alert why a channel is gone. */
    private static boolean hasErrorAlert(JSONObject response) {
        return response.optString("alerts").contains("\"type\":\"ERROR\"");
    }

    private static void checkInterrupted() throws IOException {
        if (Thread.currentThread().isInterrupted()) throw new IOException("Refresh cancelled");
    }

    private static String optionalTabPath(String type) {
        switch (type) {
            case "shorts": return "/shorts";
            case "live": return "/streams";
            case "posts": return "/posts";
            default: return null;
        }
    }

    private static JSONObject emptyFeed(String type) throws JSONException {
        return new JSONObject().put(type.equals("posts") ? "comments" : "videos", new org.json.JSONArray());
    }

    private static boolean channelHasNoFeed(JSONObject response, String type, String channelId) {
        String path = optionalTabPath(type);
        JSONObject metadata = response.optJSONObject("metadata");
        JSONObject channel = metadata == null ? null : metadata.optJSONObject("channelMetadataRenderer");
        if (path == null || response.has("error") || hasErrorAlert(response) ||
            channel == null || !channel.optString("externalId").equals(channelId)) return false;
        JSONObject contents = response.optJSONObject("contents");
        if (contents == null) return false;
        JSONObject browse = contents.optJSONObject("twoColumnBrowseResultsRenderer");
        org.json.JSONArray tabs = browse == null ? null : browse.optJSONArray("tabs");
        if (tabs == null) {
            browse = contents.optJSONObject("singleColumnBrowseResultsRenderer");
            tabs = browse == null ? null : browse.optJSONArray("tabs");
        }
        if (tabs == null) return false;
        boolean isChannelPage = false;
        for (int index = 0; index < tabs.length(); index++) {
            JSONObject item = tabs.optJSONObject(index);
            JSONObject tab = item == null ? null : item.optJSONObject("tabRenderer");
            // Channels without any content only have a Home tab showing an empty state.
            if (tab != null && Boolean.TRUE.equals(tab.opt("selected")) && isEmptyChannelContent(tab.optJSONObject("content"))) isChannelPage = true;
            Object url = tab == null ? null : find(tab.opt("endpoint"), "url");
            if (!(url instanceof String)) continue;
            if (((String) url).endsWith(path)) return false;
            if (((String) url).matches(".*/(featured|videos|shorts|streams|posts|playlists)$")) isChannelPage = true;
        }
        return isChannelPage;
    }

    private static boolean isEmptyChannelContent(JSONObject content) {
        JSONObject sectionList = content == null ? null : content.optJSONObject("sectionListRenderer");
        org.json.JSONArray sections = sectionList == null ? null : sectionList.optJSONArray("contents");
        if (sections == null) return false;
        for (int index = 0; index < sections.length(); index++) {
            JSONObject section = sections.optJSONObject(index);
            if (section != null && section.has("channelOwnerEmptyStateRenderer")) return true;
        }
        return false;
    }

    private static boolean hasSelectedContentTab(JSONObject contents, String path) {
        if (contents == null) return false;
        JSONObject browse = contents.optJSONObject("twoColumnBrowseResultsRenderer");
        Object tabs = browse == null ? null : browse.opt("tabs");
        if (tabs == null || tabs == JSONObject.NULL) {
            browse = contents.optJSONObject("singleColumnBrowseResultsRenderer");
            tabs = browse == null ? null : browse.opt("tabs");
        }
        if (!(tabs instanceof org.json.JSONArray)) return false;
        org.json.JSONArray items = (org.json.JSONArray) tabs;
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            JSONObject tab = item == null ? null : item.optJSONObject("tabRenderer");
            if (tab != null && Boolean.TRUE.equals(tab.opt("selected"))) {
                Object url = find(tab.opt("endpoint"), "url");
                return tab.optJSONObject("content") != null && (path == null || (url instanceof String && ((String) url).endsWith(path)));
            }
        }
        return false;
    }

    private static Object find(Object node, String key) {
        if (node instanceof JSONObject) {
            JSONObject object = (JSONObject) node;
            if (object.has(key)) return object.opt(key);
            for (java.util.Iterator<String> keys = object.keys(); keys.hasNext();) {
                Object found = find(object.opt(keys.next()), key);
                if (found != null) return found;
            }
        } else if (node instanceof org.json.JSONArray) {
            org.json.JSONArray array = (org.json.JSONArray) node;
            for (int i = 0; i < array.length(); i++) {
                Object found = find(array.opt(i), key);
                if (found != null) return found;
            }
        }
        return null;
    }

    private static boolean hasSelectedVideosTab(Object node) {
        if (node instanceof JSONObject) {
            JSONObject object = (JSONObject) node;
            JSONObject tab = object.optJSONObject("tabRenderer");
            if (tab != null && tab.optBoolean("selected")) {
                Object url = find(tab.opt("endpoint"), "url");
                return url instanceof String && ((String) url).endsWith("/videos");
            }
            for (java.util.Iterator<String> keys = object.keys(); keys.hasNext();) {
                if (hasSelectedVideosTab(object.opt(keys.next()))) return true;
            }
        } else if (node instanceof org.json.JSONArray) {
            org.json.JSONArray array = (org.json.JSONArray) node;
            for (int i = 0; i < array.length(); i++) if (hasSelectedVideosTab(array.opt(i))) return true;
        }
        return false;
    }

    static String emptyLiveContinuation(JSONObject response) {
        Object contents = response.opt("contents");
        if (contents == null) contents = response.opt("onResponseReceivedActions");
        if (contents == null) contents = response.opt("onResponseReceivedEndpoints");
        if (find(contents, "videoRenderer") != null || find(contents, "gridVideoRenderer") != null || find(contents, "lockupViewModel") != null) return null;
        Object command = find(contents, "continuationCommand");
        return command instanceof JSONObject ? ((JSONObject) command).optString("token", null) : null;
    }

    private static String substitute(String template, String type, String channelId) throws IOException {
        if (!channelId.matches("[A-Za-z0-9_-]+")) throw new IOException("Invalid channel ID");
        String prefix = type.equals("shorts") ? "UUSH" : type.equals("live") ? "UULV" : "UULF";
        return template.replace("%CHANNEL%", channelId).replace("%PLAYLIST%", channelId.replaceFirst("^UC", prefix));
    }

    private static String fetchRequest(JSONObject request, String type, String channelId)
        throws IOException, JSONException {
        URL url = new URL(substitute(request.getString("url"), type, channelId));
        if (!url.getProtocol().equals("https") && !url.getProtocol().equals("http")) throw new IOException("Background refresh requires HTTP or HTTPS");
        HttpURLConnection connection = (HttpURLConnection) AndroidProxy.openConnection(url);
        connection.setConnectTimeout(TIMEOUT_MILLIS);
        connection.setReadTimeout(TIMEOUT_MILLIS);
        // Never forward credentials to a redirect target.
        connection.setInstanceFollowRedirects(false);
        connection.setRequestProperty("Accept", "application/json, application/atom+xml");
        String authorization = request.optString("authorization", "");
        if (!authorization.isEmpty() && !authorization.equals("null")) connection.setRequestProperty("Authorization", authorization);
        try {
            if (request.has("body")) {
                connection.setRequestMethod("POST");
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                byte[] body = substitute(request.getString("body"), type, channelId).getBytes(StandardCharsets.UTF_8);
                try (java.io.OutputStream output = connection.getOutputStream()) { output.write(body); }
            }
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) throw new IOException("HTTP " + status);
            try (InputStream input = connection.getInputStream()) { return readResponse(input); }
        } finally {
            connection.disconnect();
        }
    }

    static String readResponse(InputStream input) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int count;
        while ((count = input.read(buffer)) >= 0) {
            // A cancelled refresh interrupts its fetches; stop downloading their bodies.
            checkInterrupted();
            if (output.size() + count > MAXIMUM_RESPONSE_BYTES) {
                throw new IOException("Subscription response is too large");
            }
            output.write(buffer, 0, count);
        }
        return output.toString(StandardCharsets.UTF_8.name());
    }
}
