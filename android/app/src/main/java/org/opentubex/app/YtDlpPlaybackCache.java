package org.opentubex.app;

import com.getcapacitor.PluginCall;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Stores each video's yt-dlp playback source in its own file, next to an index
 * that the size limit and the playlist preload status read instead of every
 * entry. Callers hold YtDlpPlugin.PLAYBACK_CACHE_LOCK.
 */
final class YtDlpPlaybackCache {
    private static final String INDEX_FILENAME = "index.json";
    private static final long EXPIRY_MARGIN_MS = 2 * 60 * 1000;
    private static final int MAX_ENTRY_BYTES = 16 * 1024 * 1024;
    private static final int DEFAULT_MAX_ENTRY_BYTES = 5 * 1024 * 1024;
    // Stream URLs expire within hours, which bounds the number of entries, so
    // the cache keeps every source a large playlist preload stores until this limit.
    private static final long MAX_TOTAL_BYTES = 500L * 1000 * 1000;
    // YouTube video IDs, and the SHA-256 hashes of the URLs of external media, which has none
    private static final String VIDEO_ID_PATTERN = "[\\w-]{11}|[0-9a-f]{64}";

    private final File directory;

    YtDlpPlaybackCache(File directory) { this.directory = directory; }

    JSONObject handle(PluginCall call) throws Exception {
        String action = call.getString("action", "");
        if (action.equals("clear")) { YtDlpFiles.deleteTree(directory); return new JSONObject(); }
        if (action.equals("usableUntil")) return usableUntil(call);

        String videoId = call.getString("videoId", "");
        if (!videoId.matches(VIDEO_ID_PATTERN)) throw new IllegalArgumentException("Invalid cache entry ID");
        File file = entryFile(videoId);
        if (action.equals("delete")) remove(videoId);
        if (action.equals("set")) set(call, videoId, file);
        if (action.equals("get") && file.isFile()) {
            JSONObject data = new JSONObject(new String(YtDlpFiles.readFile(file), StandardCharsets.UTF_8));
            if (data.optLong("expiryTime") > System.currentTimeMillis() && data.optString("cacheKey").equals(call.getString("cacheKey"))) return new JSONObject().put("entry", data);
            remove(videoId);
        }
        return new JSONObject();
    }

    private File entryFile(String videoId) { return new File(directory, videoId + ".json"); }

    private void set(PluginCall call, String videoId, File file) throws Exception {
        JSONObject data = call.getData();
        byte[] content = data.toString().getBytes(StandardCharsets.UTF_8);
        int limit = Math.max(0, Math.min(MAX_ENTRY_BYTES, call.getInt("maxEntryBytes", DEFAULT_MAX_ENTRY_BYTES)));
        if (content.length > limit) { remove(videoId); return; }

        YtDlpFiles.write(file, content);
        Map<String, JSONObject> records = readIndex();
        records.remove(videoId);
        JSONObject source = data.optJSONObject("source");
        records.put(videoId, new JSONObject()
            .put("cacheKeyHash", hash(call.getString("cacheKey", "")))
            .put("expiryTime", data.optLong("expiryTime"))
            .put("subtitlesIncluded", source != null && source.optBoolean("subtitlesIncluded"))
            .put("size", content.length));

        // Expired entries are otherwise only dropped when read.
        long now = System.currentTimeMillis();
        long totalSize = 0;
        List<String> evicted = new ArrayList<>();
        for (Iterator<Map.Entry<String, JSONObject>> iterator = records.entrySet().iterator(); iterator.hasNext();) {
            Map.Entry<String, JSONObject> record = iterator.next();
            if (now < record.getValue().optLong("expiryTime") - EXPIRY_MARGIN_MS) {
                totalSize += record.getValue().optLong("size");
            } else {
                iterator.remove();
                evicted.add(record.getKey());
            }
        }
        // The least recently stored entries go first.
        for (Iterator<Map.Entry<String, JSONObject>> iterator = records.entrySet().iterator(); totalSize > MAX_TOTAL_BYTES && iterator.hasNext();) {
            Map.Entry<String, JSONObject> record = iterator.next();
            if (record.getKey().equals(videoId)) continue;
            totalSize -= record.getValue().optLong("size");
            iterator.remove();
            evicted.add(record.getKey());
        }
        try {
            writeIndex(records);
        } catch (IOException | JSONException error) {
            // The stored index may still list the replaced source, which the new
            // file must not appear to confirm.
            file.delete();
            throw error;
        }
        for (String id : evicted) entryFile(id).delete();
        // Entries an interrupted write or an earlier version left out of the index.
        File[] files = directory.listFiles();
        if (files != null) {
            for (File entry : files) {
                String name = entry.getName();
                if (name.endsWith(".json") && !name.equals(INDEX_FILENAME) && !records.containsKey(name.substring(0, name.length() - 5))) entry.delete();
            }
        }
    }

    private void remove(String videoId) throws IOException, JSONException {
        entryFile(videoId).delete();
        Map<String, JSONObject> records = readIndex();
        if (records.remove(videoId) != null) writeIndex(records);
    }

    private JSONObject usableUntil(PluginCall call) throws Exception {
        JSONArray videoIds = call.getArray("videoIds");
        String cacheKeyHash = hash(call.getString("cacheKey", ""));
        boolean requireSubtitles = Boolean.TRUE.equals(call.getBoolean("requireSubtitles", false));
        if (videoIds == null || videoIds.length() == 0) return new JSONObject();

        Map<String, JSONObject> records = readIndex();
        long now = System.currentTimeMillis();
        long usableUntil = Long.MAX_VALUE;
        for (int i = 0; i < videoIds.length(); i++) {
            JSONObject record = records.get(videoIds.optString(i));
            if (record == null) return new JSONObject();
            long recordUsableUntil = record.optLong("expiryTime") - EXPIRY_MARGIN_MS;
            if (
                !record.optString("cacheKeyHash").equals(cacheKeyHash) ||
                now >= recordUsableUntil ||
                (requireSubtitles && !record.optBoolean("subtitlesIncluded")) ||
                !entryFile(videoIds.optString(i)).isFile()
            ) return new JSONObject();
            usableUntil = Math.min(usableUntil, recordUsableUntil);
        }
        return new JSONObject().put("usableUntil", usableUntil);
    }

    /** The stored entries, least recently stored first. */
    private Map<String, JSONObject> readIndex() throws IOException {
        Map<String, JSONObject> records = new LinkedHashMap<>();
        File index = new File(directory, INDEX_FILENAME);
        if (!index.isFile()) return records;
        try {
            JSONArray stored = new JSONArray(new String(YtDlpFiles.readFile(index), StandardCharsets.UTF_8));
            for (int i = 0; i < stored.length(); i++) {
                JSONObject record = stored.optJSONObject(i);
                String videoId = record == null ? "" : record.optString("videoId");
                if (videoId.matches(VIDEO_ID_PATTERN)) records.put(videoId, record);
            }
        } catch (JSONException error) {
            android.util.Log.w("OpenTubeXYtDlp", "Ignoring an unreadable playback cache index", error);
        }
        return records;
    }

    private void writeIndex(Map<String, JSONObject> records) throws IOException, JSONException {
        JSONArray stored = new JSONArray();
        for (Map.Entry<String, JSONObject> record : records.entrySet()) stored.put(record.getValue().put("videoId", record.getKey()));
        YtDlpFiles.write(new File(directory, INDEX_FILENAME), stored.toString().getBytes(StandardCharsets.UTF_8));
    }

    private static String hash(String value) throws NoSuchAlgorithmException {
        StringBuilder hex = new StringBuilder();
        for (byte b : MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))) hex.append(String.format("%02x", b));
        return hex.toString();
    }
}
