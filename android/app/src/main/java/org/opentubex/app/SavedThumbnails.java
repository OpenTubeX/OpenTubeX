package org.opentubex.app;

import android.content.Context;
import android.net.Uri;
import android.util.AtomicFile;
import android.util.Log;
import androidx.documentfile.provider.DocumentFile;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Saves thumbnails into the chosen folder and records which videos' were
 * saved, so automatic saves of the app and of closed-app refreshes skip them,
 * also after a restart. The desktop app keeps the same record in
 * src/main/savedThumbnailRecords.js.
 */
final class SavedThumbnails {
    private static final String TAG = "OpenTubeXThumbnails";
    private static final int MAX_RECORDED_THUMBNAILS = 10_000;
    private static SavedThumbnails instance;

    private final Context context;
    private final AtomicFile file;
    /** Video IDs and when their thumbnails were saved, oldest first */
    private LinkedHashMap<String, Long> records;

    static synchronized SavedThumbnails get(Context context) {
        Context application = context.getApplicationContext();
        if (instance == null) instance = new SavedThumbnails(application, new File(application.getFilesDir(), "saved-thumbnails.json"));
        return instance;
    }

    SavedThumbnails(Context context, File file) {
        this.context = context;
        this.file = new AtomicFile(file);
    }

    synchronized boolean has(String videoId) throws IOException {
        return load().containsKey(videoId);
    }

    /**
     * Saves a thumbnail as a new file in the folder, which Android names with a
     * number when the name is taken, and records the video.
     * @param automatic skips a video whose thumbnail was saved before
     * @return the saved file, or null when an automatic save skipped it
     */
    synchronized Uri save(String videoId, String folder, String fileName, String mimeType, byte[] data, boolean automatic) throws IOException {
        if (automatic && load().containsKey(videoId)) return null;
        DocumentFile directory = folder == null || !folder.startsWith("content://") ? null : DocumentFile.fromTreeUri(context, Uri.parse(folder));
        if (directory == null || !directory.isDirectory() || !directory.canWrite()) {
            throw new IOException("Selected folder is no longer writable; choose it again in settings");
        }
        DocumentFile created = directory.createFile(mimeType, fileName);
        if (created == null) throw new IOException("Unable to create the thumbnail file");
        try (OutputStream output = context.getContentResolver().openOutputStream(created.getUri(), "wt")) {
            if (output == null) throw new IOException("Unable to open the thumbnail file");
            output.write(data);
        } catch (IOException | RuntimeException error) {
            // Don't leave a partial file that a retry would save beside.
            try { created.delete(); } catch (RuntimeException ignored) { /* Preserve the write error. */ }
            throw error;
        }
        record(videoId);
        return created.getUri();
    }

    /** The image is saved, so a failed record only lets a later automatic save repeat it. */
    private void record(String videoId) {
        try {
            LinkedHashMap<String, Long> loaded = load();
            // Keep the newest entries last, so the oldest ones go first.
            loaded.remove(videoId);
            loaded.put(videoId, System.currentTimeMillis());
            write(loaded);
        } catch (IOException | JSONException error) {
            Log.e(TAG, "Unable to record the saved thumbnail", error);
        }
    }

    /**
     * Adds the record that builds before this one kept in the app's localStorage,
     * in the same format, behind the videos recorded here since.
     */
    synchronized void importRecords(JSONObject legacy) throws IOException, JSONException {
        Map<String, Long> loaded = load();
        java.util.List<Map.Entry<String, Long>> imported = new java.util.ArrayList<>();
        for (Iterator<String> keys = legacy.keys(); keys.hasNext();) {
            String videoId = keys.next();
            if (videoId.matches("[\\w-]{11}") && !loaded.containsKey(videoId)) imported.add(new java.util.AbstractMap.SimpleEntry<>(videoId, legacy.optLong(videoId)));
        }
        if (imported.isEmpty()) return;
        imported.sort(Map.Entry.comparingByValue());
        LinkedHashMap<String, Long> merged = new LinkedHashMap<>();
        for (Map.Entry<String, Long> entry : imported) merged.put(entry.getKey(), entry.getValue());
        merged.putAll(loaded);
        write(merged);
    }

    /** Keeps the newest entries, which are last. */
    private void write(LinkedHashMap<String, Long> loaded) throws IOException, JSONException {
        Iterator<String> oldest = loaded.keySet().iterator();
        while (loaded.size() > MAX_RECORDED_THUMBNAILS) {
            oldest.next();
            oldest.remove();
        }
        JSONObject json = new JSONObject();
        for (Map.Entry<String, Long> entry : loaded.entrySet()) json.put(entry.getKey(), entry.getValue());
        FileOutputStream output = file.startWrite();
        try {
            output.write(json.toString().getBytes(StandardCharsets.UTF_8));
            file.finishWrite(output);
        } catch (IOException error) {
            file.failWrite(output);
            throw error;
        }
        records = loaded;
    }

    /**
     * A failed read is retried later, so a save does not replace the record
     * with an empty one.
     */
    private LinkedHashMap<String, Long> load() throws IOException {
        if (records != null) return records;
        LinkedHashMap<String, Long> loaded = new LinkedHashMap<>();
        if (file.getBaseFile().exists()) {
            String contents = new String(file.readFully(), StandardCharsets.UTF_8);
            try {
                JSONObject json = new JSONObject(contents);
                for (Iterator<String> keys = json.keys(); keys.hasNext();) {
                    String videoId = keys.next();
                    if (videoId.matches("[\\w-]{11}")) loaded.put(videoId, json.optLong(videoId));
                }
            } catch (JSONException error) {
                // A corrupted record cannot be recovered, so start a new one.
                Log.e(TAG, "Unable to parse the saved thumbnails", error);
            }
        }
        records = loaded;
        return records;
    }
}
