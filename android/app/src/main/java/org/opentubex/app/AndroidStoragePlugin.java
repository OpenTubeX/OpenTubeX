package org.opentubex.app;

import android.content.Context;
import android.app.Activity;
import android.app.ActivityManager;
import android.content.Intent;
import android.net.Uri;
import android.util.AtomicFile;
import android.util.Base64;
import android.util.Log;
import androidx.activity.result.ActivityResult;
import androidx.documentfile.provider.DocumentFile;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.ActivityCallback;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

@CapacitorPlugin(name = "AndroidStorage")
public class AndroidStoragePlugin extends Plugin {
    private volatile boolean pickerOpen;
    private AndroidRecordStore records;
    // Saves thumbnails off the plugin thread, in order
    private final ExecutorService thumbnails = Executors.newSingleThreadExecutor();
    // Runs app record calls in order, off the thread other plugins share, as
    // reading every record or rebuilding the file after a deletion takes a while.
    private final ExecutorService recordWork = Executors.newSingleThreadExecutor();
    // Measures storage off the thread other plugins share, as it walks every app file.
    private final ExecutorService usageWork = Executors.newSingleThreadExecutor();

    private synchronized AndroidRecordStore records() {
        if (records == null) records = new AndroidRecordStore(getContext());
        return records;
    }

    @Override
    protected void handleOnDestroy() {
        usageWork.shutdown();
        // After the record calls still queued or running, which use the store.
        recordWork.execute(() -> {
            synchronized (this) {
                if (records != null) records.close();
            }
        });
        recordWork.shutdown();
    }

    /**
     * Returns the ID of this installation, creating it on first use. It is kept
     * where backups and device transfers leave it out, so restored app data on
     * another installation can be told apart.
     */
    @PluginMethod
    public void getInstallationMarker(PluginCall call) {
        AtomicFile file = new AtomicFile(new File(getContext().getNoBackupFilesDir(), "installation-marker"));
        try {
            String marker = "";
            if (file.getBaseFile().exists()) marker = new String(file.readFully(), StandardCharsets.UTF_8).trim();
            if (marker.isEmpty()) {
                marker = UUID.randomUUID().toString();
                FileOutputStream output = file.startWrite();
                try {
                    output.write(marker.getBytes(StandardCharsets.UTF_8));
                    file.finishWrite(output);
                } catch (IOException error) {
                    file.failWrite(output);
                    throw error;
                }
            }
            call.resolve(new JSObject().put("marker", marker));
        } catch (Exception error) {
            call.reject("Unable to read the installation marker", error);
        }
    }

    @PluginMethod
    public void readRecords(PluginCall call) {
        String filename = call.getString("filename");
        if (filename == null) { call.reject("Missing record filename"); return; }
        PluginWork.execute(recordWork, call, () -> {
            try {
                AndroidRecordStore store = records();
                JSObject result = new JSObject().put("initialized", store.initialized(filename));
                if (!call.getBoolean("metadataOnly", false)) result.put("contents", store.read(filename));
                call.resolve(result);
            } catch (Exception error) {
                call.reject("Unable to read app records", error);
            }
        });
    }

    @PluginMethod
    public void importRecords(PluginCall call) { writeRecords(call, true); }

    @PluginMethod
    public void appendRecords(PluginCall call) { writeRecords(call, false); }

    private void writeRecords(PluginCall call, boolean importing) {
        String filename = call.getString("filename");
        String contents = call.getString("contents");
        if (filename == null || contents == null) { call.reject("Missing app records"); return; }
        PluginWork.execute(recordWork, call, () -> {
            try {
                records().write(filename, contents, importing);
                call.resolve();
            } catch (Exception error) {
                call.reject("Unable to save app records", error);
            }
        });
    }

    @PluginMethod
    public void clearRecords(PluginCall call) {
        String filename = call.getString("filename");
        if (filename == null) { call.reject("Missing record filename"); return; }
        PluginWork.execute(recordWork, call, () -> {
            try {
                records().clear(filename);
                call.resolve();
            } catch (Exception error) {
                call.reject("Unable to clear app records", error);
            }
        });
    }

    @PluginMethod
    public void chooseDirectory(PluginCall call) {
        openPicker(call, new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION |
                Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION), "directoryChosen");
    }

    @ActivityCallback
    private void directoryChosen(PluginCall call, ActivityResult result) {
        pickerOpen = false;
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.resolve(new JSObject());
            return;
        }
        try {
            Uri uri = result.getData().getData();
            getContext().getContentResolver().takePersistableUriPermission(uri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            call.resolve(new JSObject().put("path", uri.toString()));
        } catch (Exception error) {
            call.reject("Unable to use selected folder", error);
        }
    }

    @PluginMethod
    public void saveFile(PluginCall call) {
        String name = call.getString("fileName", "");
        if (name.isEmpty() || name.equals(".") || name.equals("..") || name.contains("/") || name.contains("\\") || name.indexOf('\0') >= 0) {
            call.reject("Invalid export filename");
            return;
        }
        if (call.getString("data") == null) {
            call.reject("Missing export data");
            return;
        }
        String directory = call.getString("directory");
        if (directory != null) {
            writeExport(call, null);
            return;
        }
        File staged = null;
        try {
            staged = File.createTempFile("export-", ".tmp", getContext().getCacheDir());
            try (OutputStream output = new FileOutputStream(staged)) {
                output.write(Base64.decode(call.getString("data"), Base64.DEFAULT));
            }
            // Capacitor persists the entire call when the picker stops our activity.
            // Keep the bytes on disk so screenshots cannot exceed Binder's state limit.
            call.getData().remove("data");
            call.getData().put("stagedExport", staged.getName());
            if (!openPicker(call, new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(call.getString("mimeType", "application/octet-stream"))
                .putExtra(Intent.EXTRA_TITLE, name), "fileChosen")) {
                staged.delete();
            }
        } catch (Exception error) {
            if (staged != null) staged.delete();
            call.reject("Unable to prepare export file", error);
        }
    }

    /** Saves a thumbnail into the chosen folder and records it, like the closed-app refresh does. */
    @PluginMethod
    public void saveThumbnail(PluginCall call) {
        String videoId = call.getString("videoId", "");
        String name = call.getString("fileName", "");
        String data = call.getString("data");
        if (!videoId.matches("[\\w-]{11}") || name.isEmpty() || name.equals(".") || name.equals("..") ||
            name.contains("/") || name.contains("\\") || name.indexOf('\0') >= 0 || data == null) {
            call.reject("Invalid thumbnail");
            return;
        }
        // Writing to a document provider can be slow, so other plugin calls don't wait for it.
        thumbnails.execute(() -> {
            try {
                Uri saved = SavedThumbnails.get(getContext()).save(videoId, call.getString("directory"), name,
                    call.getString("mimeType", "application/octet-stream"), Base64.decode(data, Base64.DEFAULT),
                    call.getBoolean("automatic", false));
                call.resolve(new JSObject().put("saved", saved != null));
            } catch (Exception error) {
                call.reject("Unable to save file: " + error.getMessage(), error);
            }
        });
    }

    @PluginMethod
    public void hasSavedThumbnail(PluginCall call) {
        // After the saves before it, which hold the record
        thumbnails.execute(() -> {
            try {
                call.resolve(new JSObject().put("saved", SavedThumbnails.get(getContext()).has(call.getString("videoId", ""))));
            } catch (Exception error) {
                call.reject("Unable to read the saved thumbnails", error);
            }
        });
    }

    /** Takes over the record that builds before the native one kept in localStorage. */
    @PluginMethod
    public void importSavedThumbnails(PluginCall call) {
        JSObject record = call.getObject("record");
        if (record == null) {
            call.reject("Invalid record");
            return;
        }
        thumbnails.execute(() -> {
            try {
                SavedThumbnails.get(getContext()).importRecords(record);
                call.resolve();
            } catch (Exception error) {
                call.reject("Unable to import the saved thumbnails", error);
            }
        });
    }

    private boolean openPicker(PluginCall call, Intent intent, String callbackName) {
        // Capacitor keeps only one activity-result call per plugin, including across picker types.
        if (pickerOpen) {
            call.reject("A file or folder dialog is already open");
            return false;
        }
        pickerOpen = true;
        try {
            startActivityForResult(call, intent, callbackName);
            return true;
        } catch (Exception error) {
            pickerOpen = false;
            call.reject("Unable to open file picker", error);
            return false;
        }
    }

    @ActivityCallback
    private void fileChosen(PluginCall call, ActivityResult result) {
        pickerOpen = false;
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            stagedExport(call).delete();
            call.resolve(new JSObject().put("saved", false));
            return;
        }
        Uri uri = result.getData().getData();
        getBridge().execute(() -> writeExport(call, uri));
    }

    private void writeExport(PluginCall call, Uri destination) {
        DocumentFile created = null;
        File staged = destination == null ? null : stagedExport(call);
        try {
            if (destination == null) {
                DocumentFile directory = DocumentFile.fromTreeUri(getContext(), Uri.parse(call.getString("directory")));
                if (directory == null || !directory.isDirectory() || !directory.canWrite()) {
                    throw new IOException("Selected folder is no longer writable; choose it again in settings");
                }
                created = directory.createFile(call.getString("mimeType", "application/octet-stream"), call.getString("fileName"));
                if (created == null) throw new IOException("Unable to create export file");
                destination = created.getUri();
            }
            try (OutputStream output = getContext().getContentResolver().openOutputStream(destination, "wt")) {
                if (output == null) throw new IOException("Unable to open export file");
                if (staged == null) {
                    output.write(Base64.decode(call.getString("data"), Base64.DEFAULT));
                } else {
                    try (FileInputStream input = new FileInputStream(staged)) {
                        byte[] buffer = new byte[8192];
                        int length;
                        while ((length = input.read(buffer)) != -1) output.write(buffer, 0, length);
                    }
                }
            }
            call.resolve(new JSObject().put("saved", true).put("uri", destination.toString()));
        } catch (Exception error) {
            if (created != null) {
                try { created.delete(); } catch (Exception ignored) { /* Preserve the write error. */ }
            }
            call.reject("Unable to save file: " + error.getMessage(), error);
        } finally {
            if (staged != null) staged.delete();
        }
    }

    private File stagedExport(PluginCall call) {
        return new File(getContext().getCacheDir(), call.getString("stagedExport"));
    }

    @PluginMethod
    public void getUsage(PluginCall call) {
        PluginWork.execute(usageWork, call, () -> {
            try {
                measureUsage(call);
            } catch (RuntimeException error) {
                call.reject("Unable to measure storage", error);
            }
        });
    }

    private void measureUsage(PluginCall call) {
        AndroidStorage.Usage usage = getUsage(getContext());
        JSObject result = new JSObject();
        result.put("appDataBytes", usage.appDataBytes);
        result.put("cacheBytes", usage.cacheBytes);
        result.put("totalBytes", usage.totalBytes());
        // Parts of the app data that Storage settings shows on their own
        Context context = getContext();
        result.put("unfinishedDownloadBytes", AndroidStorage.size(YtDlpDownloads.stagingDirectory(context)));
        result.put("downloadToolsBytes", AndroidStorage.size(YtDlpRuntime.installationDirectory(context)));
        // IndexedDB, local storage and cookies of the WebView
        result.put("webViewDataBytes", AndroidStorage.size(new File(context.getDataDir(), "app_webview")));
        JSObject libraryFiles = new JSObject();
        for (java.util.Map.Entry<String, Long> file : AndroidStorage.fileSizes(LibraryDatabase.directory(context)).entrySet()) {
            libraryFiles.put(file.getKey(), file.getValue());
        }
        result.put("libraryFiles", libraryFiles);
        call.resolve(result);
    }

    @PluginMethod
    public void clearCache(PluginCall call) {
        CountDownLatch webViewCacheCleared = new CountDownLatch(1);

        getActivity().runOnUiThread(() -> {
            getBridge().getWebView().clearCache(true);
            webViewCacheCleared.countDown();
        });

        try {
            if (!webViewCacheCleared.await(5, TimeUnit.SECONDS)) {
                call.reject("Timed out while clearing the WebView cache");
                return;
            }
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            call.reject("Interrupted while clearing the WebView cache", error);
            return;
        }

        boolean cleared = clearCacheFiles(getContext());

        JSObject result = new JSObject();
        result.put("cleared", cleared);
        call.resolve(result);
    }

    /**
     * Deletes all app data like Clear storage in Android's settings, which also
     * cancels the background work and ends the app, so this only settles if it fails.
     */
    @PluginMethod
    public void factoryReset(PluginCall call) {
        // A canceled download deletes the file it is still saving to the user's folder.
        beforeFactoryReset("cancel the downloads", () -> YtDlpDownloads.get(getContext()).cancelAllAndWait());
        // Launchers keep the chosen icon and what the widgets last showed. The
        // widgets come last, so that the app hardly has time to update them again.
        beforeFactoryReset("reset the launcher icon", () -> AppIconPlugin.reset(getContext()));
        beforeFactoryReset("clear the widgets", () -> HomeWidgets.clear(getContext()));
        if (!getContext().getSystemService(ActivityManager.class).clearApplicationUserData()) {
            call.reject("Unable to delete the app data");
        }
    }

    private interface Step {
        void run() throws Exception;
    }

    /** Runs a step whose failure must not keep the data from being deleted. */
    private static void beforeFactoryReset(String action, Step step) {
        try {
            step.run();
        } catch (Exception error) {
            Log.w("OpenTubeXStorage", "Unable to " + action + " before the factory reset", error);
        }
    }

    static AndroidStorage.Usage getUsage(Context context) {
        return AndroidStorage.measure(context.getDataDir(), cacheDirectories(context));
    }

    static boolean clearCacheFiles(Context context) {
        synchronized (YtDlpPlugin.PLAYBACK_CACHE_LOCK) {
            boolean cleared = true;
            for (File directory : cacheDirectories(context)) cleared &= AndroidStorage.clearDirectory(directory);
            return cleared;
        }
    }

    private static File[] cacheDirectories(Context context) {
        return new File[] {
            context.getCacheDir(),
            context.getCodeCacheDir(),
            YtDlpPlugin.playbackCacheDirectory(context)
        };
    }
}
