package org.opentubex.app;

import static java.util.Arrays.asList;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.Context;
import android.net.Uri;
import android.os.SystemClock;
import android.provider.DocumentsContract;
import androidx.activity.result.ActivityResult;
import androidx.documentfile.provider.DocumentFile;
import com.getcapacitor.*;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;

import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeoutException;
import java.util.function.Consumer;

@CapacitorPlugin(name = "YtDlp")
public final class YtDlpPlugin extends Plugin {
    private final ExecutorService executor = Executors.newFixedThreadPool(3);
    // Rumble pages load for feeds and channel pages, each through a helper
    // process, so they don't hold up the playback calls.
    private final ExecutorService rumbleExecutor = Executors.newFixedThreadPool(2);
    private final Consumer<JSONObject> listener = record -> {
        try { notifyListeners("downloadStatus", JSObject.fromJSONObject(record)); }
        catch (Exception error) { android.util.Log.w("OpenTubeXYtDlp", "Unable to deliver download status", error); }
    };
    private volatile YtDlpDownloads downloads;
    private volatile boolean destroyed;
    // Guards publishing the downloads listener, apart from the plugin monitor that
    // version lookups hold and the download state read, so destroying the
    // activity never waits on them.
    private final Object downloadsLock = new Object();
    private volatile String version;
    private String ffmpegVersion;
    private String ffprobeVersion;
    static final Object PLAYBACK_CACHE_LOCK = new Object();

    private YtDlpDownloads downloads() {
        YtDlpDownloads current = downloads;
        if (current != null) return current;
        // Reading the saved download state can take a while, so destroying the
        // activity doesn't wait for it. The manager is shared by the process.
        YtDlpDownloads loaded = YtDlpDownloads.get(getContext());
        synchronized (downloadsLock) {
            if (downloads == null) {
                if (!destroyed) loaded.observe(listener);
                downloads = loaded;
            }
            return downloads;
        }
    }

    @Override public void load() {
        // Load persisted download state off the UI thread so cold startup does
        // not block WebView creation on reading yt-dlp-downloads.json.
        executor.submit(() -> {
            try {
                YtDlpDownloads current = downloads();
                if (!destroyed && current.hasQueued()) current.wake();
            } catch (RuntimeException error) {
                android.util.Log.e("OpenTubeXYtDlp", "Unable to load yt-dlp", error);
            }
        });
    }

    @Override protected void handleOnDestroy() {
        YtDlpDownloads current;
        // Pairs with downloads(): either it sees destroyed and never observes, or the
        // listener is already registered here and gets removed.
        synchronized (downloadsLock) {
            destroyed = true;
            current = downloads;
        }
        if (current != null) current.unobserve(listener);
        executor.shutdownNow();
        rumbleExecutor.shutdownNow();
    }

    private interface Operation { JSONObject run() throws Exception; }
    private void run(PluginCall call, Operation operation) { run(executor, call, operation); }
    private void run(ExecutorService pool, PluginCall call, Operation operation) {
        try {
            pool.submit(() -> {
                try { call.resolve(JSObject.fromJSONObject(operation.run())); }
                catch (Exception error) {
                    Throwable cause = error.getCause() == null ? error : error.getCause();
                    call.reject(cause.getMessage() == null ? cause.getClass().getSimpleName() : cause.getMessage());
                }
            });
        } catch (RejectedExecutionException error) {
            // The renderer can still send calls while its activity is being destroyed.
            call.reject("The app is closing");
        }
    }

    @PluginMethod public void configure(PluginCall call) {
        run(call, () -> {
            downloads().configure(call.getObject("configuration"));
            return new JSONObject();
        });
    }
    @PluginMethod public void download(PluginCall call) {
        run(call, () -> downloads().add(call.getObject("payload"), call.getArray("args"), call.getObject("configuration"), call.getData().optLong("retryDownloadId", -1L),
            call.getData().optInt("partLimit", 1)));
    }
    @PluginMethod public void list(PluginCall call) { run(call, () -> new JSONObject().put("downloads", downloads().list(call.getArray("ids")))); }
    @PluginMethod public void control(PluginCall call) {
        run(call, () -> new JSONObject().put("ok", downloads().control(call.getData().optLong("id", -1L), call.getString("action", ""), call.getInt("value", 0))));
    }
    @PluginMethod public void queue(PluginCall call) {
        run(call, () -> new JSONObject().put("ok", downloads().queue(call.getString("action", ""), call.getObject("configuration"))));
    }
    @PluginMethod public void clear(PluginCall call) {
        run(call, () -> {
            JSONArray ids = downloads().clear(call.getArray("ids"));
            notifyListeners("downloadsRemoved", new JSObject().put("ids", ids));
            return new JSONObject().put("ok", true);
        });
    }
    @PluginMethod public void deletePartialFiles(PluginCall call) {
        run(call, () -> {
            return new JSONObject().put("ok", downloads().deletePartialFiles(true));
        });
    }
    @PluginMethod public void log(PluginCall call) {
        run(call, () -> {
            JSONArray lines = downloads().log(call.getData().optLong("id", -1L));
            return new JSONObject().put("lines", lines == null ? JSONObject.NULL : lines);
        });
    }
    @PluginMethod public void remove(PluginCall call) {
        run(call, () -> {
            long id = call.getData().optLong("id", -1L);
            boolean ok = downloads().remove(id);
            if (ok) notifyListeners("downloadsRemoved", new JSObject().put("ids", new JSONArray().put(id)));
            return new JSONObject().put("ok", ok);
        });
    }
    @PluginMethod public void open(PluginCall call) {
        open(getContext(), call);
    }

    void open(Context context, PluginCall call) {
        run(call, () -> {
            Uri uri = downloads().firstFile(call.getData().optLong("id", -1L));
            if (uri == null) return new JSONObject().put("ok", false);
            Intent intent = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, context.getContentResolver().getType(uri))
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            return new JSONObject().put("ok", true);
        });
    }
    @PluginMethod public void share(PluginCall call) {
        share(getContext(), call);
    }

    void share(Context context, PluginCall call) {
        run(call, () -> {
            List<Uri> files = downloads().existingFiles(call.getData().optLong("id", -1L));
            if (files.isEmpty()) return new JSONObject().put("ok", false);
            Intent intent = new Intent(files.size() == 1 ? Intent.ACTION_SEND : Intent.ACTION_SEND_MULTIPLE)
                .setType(shareType(context, files))
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (files.size() == 1) intent.putExtra(Intent.EXTRA_STREAM, files.get(0));
            else intent.putParcelableArrayListExtra(Intent.EXTRA_STREAM, new ArrayList<>(files));
            // The chooser only passes the read grant on for URIs in the clip data.
            ClipData clip = ClipData.newRawUri("", files.get(0));
            for (Uri file : files.subList(1, files.size())) clip.addItem(new ClipData.Item(file));
            intent.setClipData(clip);
            context.startActivity(Intent.createChooser(intent, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            return new JSONObject().put("ok", true);
        });
    }

    // Receivers filter by MIME type, so mixed files share the widest type they have in common.
    private static String shareType(Context context, List<Uri> files) {
        String shared = null;
        for (Uri file : files) {
            String type = context.getContentResolver().getType(file);
            if (type == null) return "*/*";
            if (shared == null || shared.equals(type)) shared = type;
            else if (shared.split("/")[0].equals(type.split("/")[0])) shared = type.split("/")[0] + "/*";
            else return "*/*";
        }
        return shared;
    }
    @PluginMethod public void createSession(PluginCall call) {
        Intent intent = new Intent(getContext(), YouTubeSessionActivity.class);
        for (String label : asList("saveLabel", "hint", "errorLabel")) intent.putExtra(label, call.getString(label, ""));
        startActivityForResult(call, intent, "sessionCreated");
    }

    @ActivityCallback private void sessionCreated(PluginCall call, ActivityResult result) {
        if (call == null) return;
        String path = result.getResultCode() == Activity.RESULT_OK && result.getData() != null
            ? result.getData().getStringExtra("path") : "";
        call.resolve(new JSObject().put("path", path));
    }

    @PluginMethod public void chooseCookies(PluginCall call) {
        startActivityForResult(call, new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE), "cookiesChosen");
    }
    @ActivityCallback private void cookiesChosen(PluginCall call, ActivityResult result) {
        if (call == null) return;
        run(call, () -> {
            if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) return new JSONObject();
            Uri uri = result.getData().getData();
            if (uri == null) return new JSONObject();
            File cookies = new File(getContext().getNoBackupFilesDir(), "yt-dlp-cookies.txt");
            try (InputStream input = getContext().getContentResolver().openInputStream(uri)) {
                if (input == null) throw new IOException("Unable to read cookies");
                byte[] data = YtDlpFiles.read(input, 2 * 1024 * 1024);
                YtDlpCookies.save(cookies, data);
            }
            return new JSONObject().put("path", cookies.getAbsolutePath());
        });
    }
    /** The files picked for addLocalTwitchVod. Their permissions become permanent once a VOD uses them. */
    private final Set<String> pickedFiles = Collections.synchronizedSet(new HashSet<>());

    @PluginMethod public void chooseLocalTwitchVodFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        // Providers don't know the type of most chat files
        if ("media".equals(call.getString("kind"))) intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] {"video/*", "audio/*"});
        startActivityForResult(call, intent, "localTwitchVodFileChosen");
    }
    @ActivityCallback private void localTwitchVodFileChosen(PluginCall call, ActivityResult result) {
        if (call == null) return;
        run(call, () -> {
            Uri uri = result.getResultCode() != Activity.RESULT_OK || result.getData() == null ? null : result.getData().getData();
            if (uri == null || !"content".equals(uri.getScheme())) return new JSONObject();
            pickedFiles.add(uri.toString());
            return new JSONObject().put("token", uri.toString()).put("name", document(uri).getName());
        });
    }
    @PluginMethod public void addLocalTwitchVod(PluginCall call) {
        run(call, () -> {
            String media = call.getString("media", "");
            String chat = call.getString("chat", "");
            if (!pickedFiles.contains(media) || !pickedFiles.contains(chat)) throw new IllegalArgumentException("ENOENT");
            DocumentFile document = document(Uri.parse(media));
            String name = document.getName() == null ? "" : document.getName();
            String extension = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
            return new JSONObject().put("id", downloads().addLocalTwitchVod(Uri.parse(media), extension, document.length(), Uri.parse(chat), call.getData()));
        });
    }
    /** The files of the folder picked last for importDownloads, by their path in it */
    private volatile Map<String, ImportedFile> importedFiles = Map.of();
    private int importedFolderPicks;
    /** Not the plugin itself, whose monitor a lookup of yt-dlp can hold while a picker returns */
    private final Object importedFilesLock = new Object();

    private int startImportedFolderSearch() {
        synchronized (importedFilesLock) { return ++importedFolderPicks; }
    }
    /** The search of a folder picked earlier can end later. */
    private void endImportedFolderSearch(int pick, Map<String, ImportedFile> found) {
        synchronized (importedFilesLock) {
            if (pick == importedFolderPicks) importedFiles = found;
        }
    }

    @PluginMethod public void chooseImportedDownloadsFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        // Android 11 and later don't offer the download folder itself, so start where the files were
        String folder = call.getString("folder", "");
        if (!folder.isEmpty() && !folder.startsWith("/")) {
            intent.putExtra(DocumentsContract.EXTRA_INITIAL_URI,
                DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", "primary:" + folder));
        }
        startActivityForResult(call, intent, "importedDownloadsFolderChosen");
    }
    @ActivityCallback private void importedDownloadsFolderChosen(PluginCall call, ActivityResult result) {
        if (call == null) return;
        int pick = startImportedFolderSearch();
        run(call, () -> {
            Uri tree = result.getResultCode() != Activity.RESULT_OK || result.getData() == null ? null : result.getData().getData();
            if (tree == null) return new JSONObject();
            Set<String> names = new HashSet<>();
            JSONArray wanted = call.getArray("names");
            for (int i = 0; i < wanted.length(); i++) names.add(Normalizer.normalize(wanted.getString(i), Normalizer.Form.NFC));
            Map<String, ImportedFile> found = ImportedFile.find(getContext().getContentResolver(), tree, names);
            endImportedFolderSearch(pick, found);
            JSONArray files = new JSONArray();
            for (Map.Entry<String, ImportedFile> file : found.entrySet()) {
                files.put(new JSONObject().put("path", file.getKey()).put("size", file.getValue().size).put("modified", file.getValue().modified));
            }
            DocumentFile folder = DocumentFile.fromTreeUri(getContext(), tree);
            return new JSONObject().put("name", folder == null || folder.getName() == null ? "" : folder.getName()).put("files", files);
        });
    }
    @PluginMethod public void importDownloads(PluginCall call) {
        run(call, () -> {
            JSONObject result = downloads().importDownloads(call.getArray("downloads"), importedFiles, call.getArray("replacedIds"));
            notifyListeners("downloadsRemoved", new JSObject().put("ids", result.getJSONArray("removedIds")));
            return result;
        });
    }
    private DocumentFile document(Uri uri) throws IOException {
        DocumentFile document = DocumentFile.fromSingleUri(getContext(), uri);
        if (document == null || !document.exists()) throw new FileNotFoundException("ENOENT");
        return document;
    }
    @PluginMethod public void extract(PluginCall call) {
        Integer timeoutMs = call.getInt("timeoutMs");
        if (call.getData().has("timeoutMs") && (timeoutMs == null || timeoutMs < 1 || timeoutMs > 60_000)) {
            call.reject("Invalid extraction timeout");
            return;
        }
        long deadline = timeoutMs == null ? 0 : SystemClock.elapsedRealtime() + timeoutMs;
        run(call, () -> {
            if (deadline != 0 && SystemClock.elapsedRealtime() >= deadline) throw new TimeoutException("Extraction deadline expired");
            List<String> args = YtDlpArguments.validate(call.getArray("args"));
            String cookies = call.getString("cookies", "");
            boolean externalMedia = call.getBoolean("externalMedia", false);
            File temporaryCookies = null;
            boolean streamCookies = false;
            try {
                if (!cookies.isEmpty()) {
                    File allowed = new File(getContext().getNoBackupFilesDir(), "yt-dlp-cookies.txt");
                    if (!cookies.equals(allowed.getAbsolutePath()) || !allowed.isFile()) throw new IOException("Cookie file is unavailable");
                    args.addAll(asList("--cookies", cookies));
                } else if (externalMedia) {
                    temporaryCookies = File.createTempFile("yt-dlp-stream-", ".txt", getContext().getCacheDir());
                    YtDlpFiles.write(temporaryCookies, "# Netscape HTTP Cookie File\n".getBytes(StandardCharsets.UTF_8));
                    args.addAll(asList("--cookies", temporaryCookies.getAbsolutePath()));
                }
                args.add("--simulate");
                boolean detectTimeoutWarnings = call.getBoolean("detectTimeoutWarnings", false);
                YtDlpRuntime.ErrorOutput errors = new YtDlpRuntime.ErrorOutput();
                String stdout = deadline == 0
                    ? YtDlpRuntime.extract(getContext(), args, errors)
                    : YtDlpRuntime.extractBeforeDeadline(() -> YtDlpRuntime.execute(getContext(), args, null, null, errors), deadline);
                if (externalMedia) {
                    File cookieFile = temporaryCookies == null ? new File(cookies) : temporaryCookies;
                    String extractedCookies;
                    try (InputStream input = new FileInputStream(cookieFile)) {
                        extractedCookies = new String(YtDlpFiles.read(input, 2 * 1024 * 1024), StandardCharsets.UTF_8);
                    }
                    String[] outputs = stdout.trim().split("\n");
                    JSONObject info = new JSONObject(outputs[0]);
                    JSONArray requests = new JSONArray();
                    for (String output : outputs) {
                        JSONObject storyboard = new JSONObject(output).optJSONObject("storyboard");
                        if (storyboard == null || !"mhtml".equals(storyboard.optString("protocol"))) continue;
                        JSONArray fragments = storyboard.optJSONArray("fragments");
                        if (fragments == null || fragments.length() == 0) continue;
                        requests.put(storyboard);
                        break;
                    }
                    JSONArray mediaFormats = info.optJSONArray("formats");
                    // Like parseYtDlpPlaybackInfo, use the media itself when the extractor lists no formats
                    JSONObject singleFormat = info.optJSONObject("single_format");
                    if ((mediaFormats == null || mediaFormats.length() == 0) && singleFormat != null && singleFormat.opt("url") instanceof String) {
                        requests.put(singleFormat);
                    } else if (mediaFormats != null) {
                        for (int index = 0; index < mediaFormats.length(); index++) {
                            requests.put(mediaFormats.get(index));
                        }
                    }
                    JSONObject subtitles = info.optJSONObject("requested_subtitles");
                    if (subtitles != null) {
                        for (java.util.Iterator<String> names = subtitles.keys(); names.hasNext();) {
                            JSONObject subtitle = subtitles.optJSONObject(names.next());
                            if (subtitle != null) requests.put(subtitle);
                        }
                    }
                    streamCookies = ExternalStreamRequestRegistry.shared().register(requests, extractedCookies);
                }
                JSONObject result = new JSONObject().put("stdout", stdout).put("stderr", errors.message())
                    .put("incomplete", detectTimeoutWarnings && errors.timedOut);
                // Metadata whose streams need cookies, which stay in memory, is not cached for later sessions
                if (externalMedia) result.put("streamCookies", streamCookies);
                return result;
            } finally {
                if (temporaryCookies != null) temporaryCookies.delete();
            }
        });
    }
    /** Registers the headers of external media again when a later session reuses its cached metadata. */
    @PluginMethod public void registerStreamRequests(PluginCall call) {
        run(call, () -> {
            JSONArray requests = call.getArray("requests");
            if (requests == null || requests.length() > 1000) throw new IllegalArgumentException("Invalid stream requests");
            ExternalStreamRequestRegistry.shared().registerHeaders(requests);
            return new JSONObject();
        });
    }
    @PluginMethod public void registerTwitchVod(PluginCall call) {
        run(call, () -> new JSONObject().put("id",
            ExternalStreamRequestRegistry.shared().registerTwitchVod(call.getArray("urls"))));
    }
    @PluginMethod public void unregisterTwitchVod(PluginCall call) {
        run(call, () -> {
            ExternalStreamRequestRegistry.shared().unregisterTwitchVod(call.getString("id", ""));
            return new JSONObject();
        });
    }
    @PluginMethod public void subtitle(PluginCall call) {
        run(call, () -> {
            try {
                return new JSONObject().put("text", YtDlpSubtitle.download(getContext(), call.getString("url", ""), call.getString("cookies", "")));
            } catch (Exception error) {
                // Runtime failures may contain signed subtitle URLs or cookie details.
                return new JSONObject().put("error", "Unable to load subtitle with configured cookies");
            }
        });
    }
    private synchronized JSONObject infoResult() throws Exception {
        YtDlpRuntime.initialize(getContext());
        if (version == null) version = YtDlpRuntime.extract(getContext(), asList("--version"));
        if (ffmpegVersion == null) ffmpegVersion = YtDlpRuntime.ffmpegVersion(getContext(), "ffmpeg");
        if (ffprobeVersion == null) ffprobeVersion = YtDlpRuntime.ffmpegVersion(getContext(), "ffprobe");
        JSONObject binary = new JSONObject().put("source", "managed").put("available", true).put("path", "");
        return new JSONObject().put("ytDlp", new JSONObject(binary.toString()).put("version", version).put("supportedBrowsers", new JSONArray()))
            .put("ffmpeg", new JSONObject(binary.toString()).put("version", ffmpegVersion))
            .put("ffprobe", new JSONObject(binary.toString()).put("version", ffprobeVersion));
    }
    @PluginMethod public void info(PluginCall call) { run(call, this::infoResult); }
    @PluginMethod public void fetchRumblePage(PluginCall call) {
        long requestedAt = System.nanoTime();
        run(rumbleExecutor, call, () -> RumblePages.fetch(call.getString("url"), payload -> RumbleManifestTransport.send(getContext(), payload), requestedAt));
    }
    /** Settles once the user passed Cloudflare's check on the page, or left it. */
    @PluginMethod public void passRumbleChallenge(PluginCall call) {
        String url = call.getString("url");
        if (!RumblePages.isRumblePage(url)) {
            call.reject("Not a Rumble page");
            return;
        }
        startActivityForResult(call, new Intent(getContext(), RumbleChallengeActivity.class).putExtra("url", url), "rumbleChallengeClosed");
    }
    @ActivityCallback private void rumbleChallengeClosed(PluginCall call, ActivityResult result) {
        if (call != null) call.resolve();
    }

    private static String repository(String channel) {
        return "nightly".equals(channel) ? "yt-dlp/yt-dlp-nightly-builds" : "master".equals(channel) ? "yt-dlp/yt-dlp-master-builds" : "yt-dlp/yt-dlp";
    }
    @PluginMethod public void checkUpdate(PluginCall call) {
        run(call, () -> {
            if (!"yt-dlp".equals(call.getString("binary"))) return new JSONObject().put("available", false);
            YtDlpRuntime.initialize(getContext());
            String tag = YtDlpRelease.latestTag("https://github.com", repository(call.getString("channel")));
            return new JSONObject().put("available", !tag.equals(YtDlpRuntime.installedVersion(getContext())));
        });
    }
    @PluginMethod public void update(PluginCall call) {
        run(call, () -> {
            String binary = call.getString("binary");
            if (!"yt-dlp".equals(binary)) return new JSONObject().put("error", "FFmpeg is updated with the Android app");
            notifyListeners("binaryProgress", new JSObject().put("binary", binary).put("percent", JSONObject.NULL).put("inProgress", true));
            try {
            boolean updated = YtDlpRuntime.update(getContext(), repository(call.getString("channel")));
            version = null;
            JSONObject result = infoResult();
            notifyListeners("binaryUpdated", new JSObject().put("binary", binary));
            return new JSONObject().put("updated", updated).put("version", result.getJSONObject("ytDlp").getString("version"));
            } finally { notifyListeners("binaryProgress", new JSObject().put("binary", binary).put("percent", 100).put("inProgress", false)); }
        });
    }
    @PluginMethod public void cache(PluginCall call) {
        cache(getContext(), call);
    }

    static File playbackCacheDirectory(Context context) {
        return new File(context.getNoBackupFilesDir(), "yt-dlp-playback");
    }

    void cache(Context context, PluginCall call) {
        run(call, () -> {
            synchronized (PLAYBACK_CACHE_LOCK) {
            // Keep signed playback URLs across restarts and APK replacements,
            // outside Android's reclaimable cache and device backups.
            File directory = playbackCacheDirectory(context);
            directory.mkdirs();
            return new YtDlpPlaybackCache(directory).handle(call);
            }
        });
    }
}
