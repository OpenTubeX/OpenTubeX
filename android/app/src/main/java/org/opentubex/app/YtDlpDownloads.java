package org.opentubex.app;

import static java.util.Arrays.asList;

import android.content.Context;
import android.content.Intent;
import android.content.UriPermission;
import android.net.Uri;
import android.os.SystemClock;
import android.provider.DocumentsContract;
import android.util.AtomicFile;
import android.util.Log;
import androidx.documentfile.provider.DocumentFile;
import androidx.work.BackoffPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.WorkRequest;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
import java.util.regex.Pattern;

/** Native queue ownership keeps downloads independent of WebView and activity lifetime. */
final class YtDlpDownloads {
    interface Conditions {
        /** Without a network, neither this nor {@link #metered} is true. */
        boolean unmetered();
        boolean metered();
        boolean charging();
        /** Wakes the queue once every requested state is reached. */
        void wakeWhen(boolean unmetered, boolean charging);
    }

    private static YtDlpDownloads instance;
    private static final List<String> ACTIVE = asList("queued", "preparing", "downloading", "processing", "paused", "pausing");
    private static final Pattern PROGRESS = Pattern.compile("^\\[download]\\s+(\\d+(?:\\.\\d+)?)%(?:.*?\\bat\\s+(\\S+))?(?:.*?\\bETA\\s+(\\S+))?");
    // The live line that the renderer's arguments print, which each download replaces with its own
    private static final String LIVE_PRINT = "video:__OPENTUBEX_LIVE__:%(is_live)s\t%(duration|)s";
    // The keys of FFmpeg's -progress output used for live recordings and FFmpeg-backed downloads
    private static final Pattern FFMPEG_PROGRESS = Pattern.compile("^(out_time_us|total_size|speed|progress)=\\s*(\\S+)$");
    private static final Pattern FFMPEG_SPEED = Pattern.compile("^(\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)x$");
    private static final Pattern DOWNLOAD_TIME = Pattern.compile("^(?:\\d+:)?[0-5]?\\d:[0-5]\\d(?:\\.\\d+)?$");
    // Every key of FFmpeg's -progress output, which only the progress handling reads
    private static final Pattern FFMPEG_PROGRESS_LINE = Pattern.compile("^[a-z0-9_]+=");
    // yt-dlp starts each video's extraction, also the next one of a playlist, with this line
    private static final Pattern EXTRACTION_START = Pattern.compile("^\\[[^\\]]+] Extracting URL: ");
    private static final Pattern POSTPROCESSOR_NAME = Pattern.compile("^[A-Za-z0-9]{1,40}$");
    private static final Pattern CONTROL_SEQUENCES = Pattern.compile("\u001b\\[[0-9;?]*[A-Za-z]|[\u0000-\u0008\u000b-\u001f\u007f]");
    private static final String PROCESSING_PREFIX = "__OPENTUBEX_PROCESSING__:";
    /** The name src/ytDlpPlugins/opentubex_twitch_chat.py saves the chat of a Twitch VOD under, instead of the media file's extension */
    private static final String CHAT_FILE_SUFFIX = ".chat.json.gz";
    static final int MAX_OUTPUT_LINE_LENGTH = 300;
    static final int MAX_LOG_LINE_LENGTH = 2000;
    static final int MAX_LOG_LINES = 1000;
    // Logs stay in memory until the process ends, so only the latest downloads keep theirs
    static final int MAX_LOGGED_DOWNLOADS = 50;
    private static final int MAX_REMOVED_AUTOMATIC = 1000;
    /** What the current phase does, see the step of YtDlpDownloadStatus in src/main/ytDlpDownloads.js */
    private static final List<String> ACTIVITY_KEYS = asList("step", "output", "stepStartedAt");
    static final String TWITCH_CHAT_STEP = "OpenTubeXTwitchChat";
    /** The post-processors that ask servers for chats, captions and segments */
    private static final List<String> NETWORK_STEPS = asList(TWITCH_CHAT_STEP, "OpenTubeXCaptionTranslation", "SponsorBlock");
    static final long STOP_UNANSWERED_MS = 10_000;
    private static final long PROGRESS_SAVE_INTERVAL_MS = 30_000;
    private static final String STAGING_NAME = "yt-dlp-downloads";
    // Partial files waiting for deletion, moved aside so a retry cannot reuse them meanwhile
    private static final String DISCARDED_PREFIX = "discarded-";
    private static final java.util.concurrent.ExecutorService STAGING_CLEANUP =
        java.util.concurrent.Executors.newSingleThreadExecutor();
    private final Context context;
    private final AtomicFile file;
    private long savedAt;
    // Whether the saved queue lacks changes, because writing it failed
    private boolean unsaved;
    private final File staging;
    private final Runnable schedule;
    private final Map<Long, JSONObject> records = new LinkedHashMap<>();
    private final Set<Long> running = new HashSet<>();
    // A playlist takes several slots for parallel processes. Each claim keeps
    // the number it still holds, so a late part cannot release a newer claim's.
    private final Map<Long, int[]> slots = new HashMap<>();
    private int usedSlots;
    private final Map<Long, Thread> threads = new HashMap<>();
    private final Map<Long, List<JSONObject>> partProgress = new HashMap<>();
    private final List<Consumer<JSONObject>> listeners = new CopyOnWriteArrayList<>();
    // yt-dlp's output of each download's latest run, guarded by its own monitor so parts never wait for the queue
    private final LinkedHashMap<Long, ArrayDeque<String>> logs = new LinkedHashMap<>();
    // Downloads whose throttled progress waits for a delayed publish
    private final Set<Long> pendingPublishes = new HashSet<>();
    /** The active downloads when the user swiped their notification away, guarded by this lock. Later ones show it again. */
    final Set<Long> dismissed = new HashSet<>();
    private static final java.util.concurrent.ScheduledExecutorService DELAYED_PUBLISHES =
        java.util.concurrent.Executors.newSingleThreadScheduledExecutor();
    private long counter;
    private boolean paused;
    private int concurrency = 2;
    private int bandwidth;
    private JSONObject configuration = new JSONObject();
    /**
     * Videos whose automatic download was removed, oldest first. They have no record
     * anymore, but the feeds that background refreshes check still list them.
     */
    private final Set<String> removedAutomatic = new LinkedHashSet<>();
    Conditions conditions;
    private String scheduledConditions;

    static synchronized YtDlpDownloads get(Context context) {
        Context application = context.getApplicationContext();
        if (instance == null) {
            instance = new YtDlpDownloads(application, application.getNoBackupFilesDir(), () ->
                WorkManager.getInstance(application).enqueueUniqueWork("yt-dlp-downloads", ExistingWorkPolicy.APPEND_OR_REPLACE,
                    // While the app is closed, the worker pauses every few minutes and starts again after this
                    // delay. The default one doubles each time, up to five hours, which also holds up downloads
                    // that the user starts meanwhile.
                    new OneTimeWorkRequest.Builder(YtDlpDownloadWorker.class)
                        .setBackoffCriteria(BackoffPolicy.LINEAR, WorkRequest.MIN_BACKOFF_MILLIS, TimeUnit.MILLISECONDS).build()));
            YtDlpDownloads downloads = instance;
            // Earlier versions kept the partial files of canceled downloads, and a
            // download removed while its files were deleted can leave some behind.
            STAGING_CLEANUP.execute(() -> {
                try { downloads.deletePartialFiles(false); }
                catch (RuntimeException error) { Log.w("YtDlpDownloads", "Unable to delete leftover partial files", error); }
            });
        }
        return instance;
    }

    /** Where downloads keep their partial files until they are exported */
    static File stagingDirectory(Context context) {
        return new File(context.getNoBackupFilesDir(), STAGING_NAME);
    }

    YtDlpDownloads(Context context, File directory, Runnable schedule) {
        this.context = context;
        this.schedule = schedule;
        conditions = YtDlpDownloadConditionsWorker.conditions(context);
        staging = new File(directory, STAGING_NAME);
        file = new AtomicFile(new File(directory, "yt-dlp-downloads.json"));
        if (!YtDlpFiles.exists(file)) return;
        try (InputStream input = file.openRead()) {
            byte[] bytes = YtDlpFiles.read(input, 32 * 1024 * 1024);
            if (bytes.length == 0) return;
            JSONObject saved = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
            configuration = saved.optJSONObject("configuration");
            if (configuration == null) configuration = new JSONObject();
            counter = saved.optLong("counter");
            paused = saved.optBoolean("paused");
            concurrency = saved.optInt("concurrency", 2);
            bandwidth = saved.optInt("bandwidth");
            JSONArray list = saved.optJSONArray("records");
            if (list != null) for (int i = 0; i < list.length(); i++) {
                JSONObject record = list.getJSONObject(i);
                String status = record.optString("status");
                if (asList("preparing", "downloading", "processing", "pausing").contains(status)) {
                    record.put("status", paused || status.equals("pausing") ? "paused" : "queued");
                }
                clearActivity(record);
                records.put(record.getLong("id"), record);
            }
            JSONArray removed = saved.optJSONArray("removedAutomatic");
            for (int i = 0; removed != null && i < removed.length(); i++) removedAutomatic.add(removed.getString(i));
        } catch (Exception error) {
            // Preserve corrupt history rather than silently replacing it with an empty queue.
            throw new IllegalStateException("Unable to read Android download history", error);
        }
    }

    synchronized void configure(JSONObject config) {
        configuration = config;
        concurrency = Math.max(1, Math.min(10, config.optInt("concurrency", 2)));
        bandwidth = Math.max(0, Math.min(10_000_000, config.optInt("bandwidth")));
        save();
        // Disabled requirements release waiting downloads.
        if (hasQueued()) wake();
    }

    /**
     * yt-dlp prints a direct media file's ID from its address unescaped, both in
     * templates and in its own lines, so an encoded line break in a feed's
     * enclosure could start a line of its own. Only the lines with a download's
     * random token record its files or mark it live, like src/main/ytDlpDownloads.js.
     */
    static String newLineToken() {
        return UUID.randomUUID().toString().replace("-", "");
    }

    static String fileLinePrefix(String token) {
        return "__OPENTUBEX_FILE_" + token + "__:";
    }

    static String liveLinePrefix(String token) {
        return "__OPENTUBEX_LIVE_" + token + "__:";
    }

    /** Reads the line of a completed file, whose fields are JSON so they cannot add fields of their own. */
    static JSONObject parseCompletedFile(String line, String prefix) throws Exception {
        if (!line.startsWith(prefix)) return null;
        String[] fields = line.substring(prefix.length()).split("\t", -1);
        if (fields.length != 8) return null;
        Object[] values = new Object[fields.length];
        for (int i = 0; i < fields.length; i++) values[i] = new org.json.JSONTokener(fields[i]).nextValue();
        if (!(values[0] instanceof String) || !(values[7] instanceof String)) return null;
        JSONObject item = new JSONObject().put("videoId", values[0]).put("path", values[7]);
        String[] keys = {"duration", "width", "height"};
        for (int i = 0; i < keys.length; i++) {
            if (values[i + 1] instanceof Number number && Double.isFinite(number.doubleValue())) item.put(keys[i], number.doubleValue());
        }
        String[] textKeys = {"author", "authorId", "title"};
        for (int i = 0; i < textKeys.length; i++) {
            if (values[i + 4] instanceof String) item.put(textKeys[i], values[i + 4]);
        }
        return item;
    }

    synchronized void discover(String channelId, String feedType, JSONObject response) throws Exception {
        if (!configuration.optBoolean("enabled")) return;
        JSONObject rules = configuration.optJSONObject("rules");
        JSONObject entry = rules == null ? null : rules.optJSONObject(channelId);
        if (entry == null) return;
        JSONObject rule = entry.getJSONObject("rule");
        JSONArray videos = SubscriptionRefreshDownloadMetadata.forDownloads(response, System.currentTimeMillis()).optJSONArray("videos");
        if (videos == null) return;
        Set<String> finished = UploadNotifications.finishedVideos(context);
        for (int i = 0; i < videos.length(); i++) {
            JSONObject video = videos.optJSONObject(i);
            if (video == null || !YtDlpAutomaticDownloads.matches(video, feedType, rule, System.currentTimeMillis())) continue;
            String videoId = video.getString("videoId");
            // Like the refreshes of the open app, for which watched videos aren't new
            if (finished.contains(videoId)) continue;
            JSONObject payload = new JSONObject(entry.getJSONObject("payload").toString());
            payload.put("videoId", videoId).put("title", video.optString("title", videoId));
            JSONArray thumbnails = video.optJSONArray("videoThumbnails");
            if (thumbnails != null && thumbnails.length() > 0) payload.put("thumbnail", thumbnails.getJSONObject(thumbnails.length() - 1).optString("url"));
            JSONArray args = new JSONArray();
            JSONArray template = entry.getJSONArray("args");
            for (int n = 0; n < template.length(); n++) {
                String arg = template.getString(n);
                args.put(arg.equals("https://www.youtube.com/watch?v=___________") ? "https://www.youtube.com/watch?v=" + videoId : arg);
            }
            add(payload, args, configuration, -1);
        }
    }

    void observe(Consumer<JSONObject> listener) { listeners.add(listener); }
    void unobserve(Consumer<JSONObject> listener) { listeners.remove(listener); }

    synchronized JSONObject add(JSONObject payload, JSONArray args, JSONObject config, long retryId) throws Exception {
        return add(payload, args, config, retryId, 1);
    }

    /** @param partLimit how many yt-dlp processes can download parts of the playlist at the same time */
    synchronized JSONObject add(JSONObject payload, JSONArray args, JSONObject config, long retryId, int partLimit) throws Exception {
        if (!config.optBoolean("enabled")) return new JSONObject().put("error", "downloads-disabled");
        // A template can have its own folder
        String folder = payload.optString("folder", "");
        if (folder.isEmpty()) folder = config.optString("folder");
        if (!folder.startsWith("content://")) return new JSONObject().put("error", "download-folder-required");
        DocumentFile target = DocumentFile.fromTreeUri(context, Uri.parse(folder));
        if (target == null || !target.canWrite()) return new JSONObject().put("error", "download-folder-unavailable");
        YtDlpArguments.validate(args);
        boolean retriedByUser = retryId >= 0;
        boolean failureNotified = false;
        if (payload.optBoolean("automatic")) {
            String videoId = payload.optString("videoId");
            if (retryId < 0 && removedAutomatic.contains(videoId)) return new JSONObject().put("skipped", "already-downloaded");
            for (JSONObject record : records.values()) {
                if (!record.optString("videoId").equals(videoId)) continue;
                if (!asList("failed", "cancelled").contains(record.optString("status"))) {
                    return new JSONObject().put("skipped", "already-downloaded");
                }
                // Every feed refresh can try a failed one again, which would add a record each time. One with files
                // keeps its record, as removing it deletes those files and must not include the ones of the retry.
                long id = record.getLong("id");
                if (record.optBoolean("automatic")) failureNotified = record.optBoolean("failureNotified");
                if (retryId < 0 && record.optBoolean("automatic") && !running.contains(id) &&
                    record.getJSONArray("destinations").length() == 0) retryId = id;
            }
        }
        configure(config);
        JSONObject previous = records.get(retryId);
        if (previous != null && (running.contains(retryId) || ACTIVE.contains(previous.optString("status")))) return new JSONObject().put("error", "download-active");
        long position = ++counter;
        long id = previous == null ? position : retryId;
        JSONObject record = previous == null ? new JSONObject() : previous;
        for (String key : asList("videoId", "playlistId", "playlistKey", "title", "thumbnail", "mode", "template")) record.put(key, payload.optString(key));
        record.put("id", id).put("retryPayload", new JSONObject(payload.toString())).put("automatic", payload.optBoolean("automatic"));
        record.put("args", args).put("partLimit", Math.max(1, Math.min(10, partLimit))).put("folder", folder).put("status", paused ? "paused" : "queued");
        // Validate at execution so missing sessions also leave a visible failed automatic download.
        boolean useCookies = !payload.has("externalUrl") && config.optBoolean("useCookies");
        record.put("useCookies", useCookies)
            .put("cookies", useCookies ? config.optString("cookies") : "");
        record.put("queuePosition", position).put("percent", 0).put("speed", JSONObject.NULL).put("eta", JSONObject.NULL);
        record.put("errorMessage", JSONObject.NULL).put("started", false);
        if (retriedByUser) record.remove("failureNotified");
        else if (previous == null && failureNotified) record.put("failureNotified", true);
        // The app saves the files of a retried download itself
        record.remove("imported");
        clearCurrentVideo(record);
        record.remove("waitingFor");
        if (!record.has("destinations")) record.put("destinations", new JSONArray()).put("files", new JSONArray());
        records.put(id, record);
        publish(record);
        // The worker can have noticed a dismissal only now, which was before this download
        dismissed.remove(id);
        save();
        refreshWaiting();
        wake();
        return new JSONObject().put("id", id).put("waitingFor", record.opt("waitingFor"));
    }

    void wake() {
        schedule.run();
    }

    private File cookieFile(String path) throws IOException {
        File cookies = new File(context.getNoBackupFilesDir(), "yt-dlp-cookies.txt");
        if (!cookies.getAbsolutePath().equals(path) || !cookies.isFile()) throw new IOException("Cookie file is unavailable");
        return cookies;
    }

    synchronized void conditionsMet() {
        scheduledConditions = null;
        wake();
    }

    /**
     * Stops the parts of running downloads that need an unmetered network once the network is metered. Then run()
     * saves what they finished and puts the download back in the queue, where it keeps its partial files. A live
     * recording would start over, so it ends and is saved.
     */
    private void stopOnMeteredNetwork() throws Exception {
        List<Long> restricted = new ArrayList<>();
        for (long id : running) {
            List<JSONObject> parts = partProgress.get(id);
            if (parts != null && isExecuting(id) && YtDlpAutomaticDownloads.requiresUnmetered(records.get(id), configuration) &&
                parts.stream().anyMatch(YtDlpDownloads::usesNetwork)) restricted.add(id);
        }
        if (restricted.isEmpty() || !conditions.metered()) return;
        for (long id : restricted) {
            control(id, "stop", 0);
            List<JSONObject> parts = partProgress.get(id);
            for (int index = 0; index < parts.size(); index++) {
                JSONObject part = parts.get(index);
                if (usesNetwork(part) && !isRecording(part) && YtDlpRuntime.stop(id, index)) part.put("stopped", true);
            }
        }
    }

    /** Processing works on files that are downloaded already, except for the steps in NETWORK_STEPS. */
    static boolean usesNetwork(JSONObject part) {
        String status = part.optString("status");
        return !part.optBoolean("done") && (asList("preparing", "downloading").contains(status) ||
            status.equals("processing") && NETWORK_STEPS.contains(part.optString("step")));
    }

    /** Whether a part records a live stream or saves what it recorded */
    private static boolean isRecording(JSONObject part) {
        return part.optBoolean("live") && !part.optString("status").equals("preparing");
    }

    /** Marks queued downloads whose requirements are unmet and returns whether any queued download can start. */
    private synchronized boolean refreshWaiting() throws Exception {
        boolean requireUnmetered = configuration.optBoolean("requireUnmetered") || configuration.optBoolean("automaticRequireUnmetered");
        boolean requireCharging = configuration.optBoolean("automaticRequireCharging");
        boolean unmetered = !requireUnmetered || conditions.unmetered();
        boolean charging = !requireCharging || conditions.charging();
        boolean startable = false;
        String waiting = null;
        boolean changed = false;
        for (JSONObject record : records.values()) {
            if (!record.optString("status").equals("queued")) continue;
            String waitingFor = YtDlpAutomaticDownloads.waitingFor(record, configuration, unmetered, charging);
            if (!Objects.equals(waitingFor, record.has("waitingFor") ? record.optString("waitingFor") : null)) {
                if (waitingFor == null) record.remove("waitingFor");
                else record.put("waitingFor", waitingFor);
                publish(record);
                changed = true;
            }
            if (waitingFor == null) startable = true;
            else waiting = waitingFor;
        }
        if (changed) save();
        // Wake for the reason shown so the next unmet requirement replaces it.
        if (waiting != null && !waiting.equals(scheduledConditions)) {
            scheduledConditions = waiting;
            conditions.wakeWhen(waiting.equals("unmetered"), waiting.equals("charging"));
        }
        return startable;
    }

    synchronized List<Long> claim() throws Exception {
        stopOnMeteredNetwork();
        refreshWaiting();
        List<JSONObject> pending = records.values().stream()
            .filter(record -> record.optString("status").equals("queued") && !record.has("waitingFor") && !running.contains(record.optLong("id")))
            .sorted(Comparator.comparingLong(record -> record.optLong("queuePosition")))
            .collect(java.util.stream.Collectors.toList());
        List<Long> ids = new ArrayList<>();
        for (JSONObject record : pending) {
            if (usedSlots >= concurrency) break;
            long id = record.getLong("id");
            int granted = Math.min(Math.max(1, record.optInt("partLimit", 1)), concurrency - usedSlots);
            usedSlots += granted;
            slots.put(id, new int[] {granted});
            running.add(id);
            clearActivity(record);
            record.put("status", "preparing").put("started", true).put("stepStartedAt", System.currentTimeMillis());
            ids.add(id);
            publish(record);
        }
        // The worker asks every second. Without a new claim, only the progress changed, so
        // it is saved now and then for the row that a restarted app shows.
        if (!ids.isEmpty() || SystemClock.elapsedRealtime() - savedAt >= PROGRESS_SAVE_INTERVAL_MS) save();
        return ids;
    }

    synchronized boolean hasRunning() { return !running.isEmpty(); }

    /** Releases one slot of a claim, or with {@code all} every slot it still holds. */
    private synchronized void releaseSlots(int[] claim, boolean all) {
        int released = all ? claim[0] : Math.min(1, claim[0]);
        claim[0] -= released;
        usedSlots -= released;
        if (released > 0) notifyAll();
    }
    synchronized boolean hasQueued() {
        try { return refreshWaiting(); }
        catch (Exception error) { throw new IllegalStateException(error); }
    }

    void run(long id) {
        JSONObject record;
        synchronized (this) {
            record = records.get(id);
            threads.put(id, Thread.currentThread());
        }
        File root = new File(staging, Long.toString(id));
        try {
            if (!isExecuting(id)) return;
            // Before the checks that can fail, so a failed retry does not show the previous run's log
            startLog(id);
            root.mkdirs();
            String lineToken = newLineToken();
            String fileLine = fileLinePrefix(lineToken);
            String liveLine = liveLinePrefix(lineToken);
            List<String> args = new ArrayList<>(YtDlpArguments.validate(record.getJSONArray("args")));
            args.replaceAll(arg -> arg.equals(LIVE_PRINT) ? "video:" + liveLine + "%(is_live)s\t%(duration|)s" : arg);
            List<String> common = new ArrayList<>(asList("--paths", root.getAbsolutePath(), "--paths", "temp:" + new File(root, "temp").getAbsolutePath(),
                "--newline", "--progress", "--no-simulate",
                // yt-dlp records live streams with FFmpeg, which reports no progress to yt-dlp.
                // Outside quiet mode, FFmpeg would also print its statistics, which end in carriage
                // returns instead of line breaks, and stream details among yt-dlp's errors.
                "--downloader-args", "ffmpeg:-progress pipe:1 -nostats -loglevel error",
                "--print", "after_move:" + fileLine + "%(id)j\t%(duration)j\t%(width)j\t%(height)j\t%(channel,uploader|null)j\t%(channel_id|null)j\t%(title)j\t%(filepath)j"));
            int[] claim;
            synchronized (this) {
                if (record.optBoolean("useCookies")) {
                    File cookies = cookieFile(record.optString("cookies"));
                    common.addAll(asList("--cookies", cookies.getAbsolutePath()));
                }
                if (bandwidth > 0) common.addAll(asList("--limit-rate", Math.max(1, bandwidth / concurrency) + "K"));
                // Translating on the device promises to send no text anywhere, which the caption translation
                // post-processor's fallback does, so it stays off until the renderer says otherwise. Last, so
                // custom arguments cannot turn it back on.
                if (!configuration.optBoolean("translateCaptions", false)) {
                    common.addAll(asList("--extractor-args", "opentubex:caption_translation=off"));
                }
                long estimate = record.getJSONObject("retryPayload").optLong("estimatedSizeBytes");
                record.put("availableSpaceBytes", root.getUsableSpace());
                if (estimate > 0 && root.getUsableSpace() < estimate) throw new IOException("INSUFFICIENT_SPACE");
                claim = slots.computeIfAbsent(id, ignored -> new int[] {1});
            }
            List<List<String>> parts = splitArguments(args, record.getJSONObject("retryPayload"), Math.max(1, claim[0]));
            for (List<String> part : parts) part.addAll(common);
            // The claim keeps a slot for each part, so return those no part uses.
            int surplus = claim[0] - parts.size();
            for (int unused = 0; unused < surplus; unused++) releaseSlots(claim, false);
            synchronized (this) {
                List<JSONObject> states = new ArrayList<>();
                long startedAt = System.currentTimeMillis();
                for (int part = 0; part < parts.size(); part++) {
                    states.add(new JSONObject().put("status", "preparing").put("percent", 0).put("stage", "preparing").put("stepStartedAt", startedAt));
                }
                partProgress.put(id, states);
            }
            int partCount = parts.size();
            StringBuffer completedOutput = new StringBuffer();
            // The runtime's error only keeps the end of the output, where progress
            // lines can hide a playlist's earlier per-video errors.
            ArrayDeque<String> errorLines = new ArrayDeque<>();
            Exception[] errors = new Exception[parts.size()];
            AtomicInteger unfinished = new AtomicInteger(parts.size());
            List<Runnable> downloads = new ArrayList<>();
            for (int index = 0; index < parts.size(); index++) {
                int part = index;
                downloads.add(() -> {
                    try {
                        YtDlpRuntime.execute(context, parts.get(part), YtDlpRuntime.processName(id, part), line -> {
                            // One call, so parts running at the same time cannot interleave a record.
                            if (line.startsWith(fileLine)) completedOutput.append(line + '\n');
                            appendLog(id, partCount > 1 ? "[" + (part + 1) + "/" + partCount + "] " : "", line);
                            if (line.startsWith("ERROR:")) synchronized (errorLines) {
                                errorLines.add(line);
                                if (errorLines.size() > 5) errorLines.removeFirst();
                            }
                            progress(id, part, line, liveLine);
                        });
                    } catch (Exception error) {
                        // Keep the interrupt, so joinAll also stops parts whose process has not started yet.
                        if (error instanceof InterruptedException) Thread.currentThread().interrupt();
                        errors[part] = error;
                    } finally {
                        finishPart(id, part);
                        // Finished parts free their slot for other downloads, and the
                        // last one keeps it until the export finishes.
                        if (unfinished.decrementAndGet() > 0) releaseSlots(claim, false);
                    }
                });
            }
            List<Thread> helpers = new ArrayList<>();
            for (Runnable download : downloads.subList(1, downloads.size())) {
                Thread helper = new Thread(download, "yt-dlp-download-part");
                helpers.add(helper);
                helper.start();
            }
            downloads.get(0).run();
            joinAll(helpers);
            Exception downloadError = null;
            for (Exception error : errors) if (downloadError == null) downloadError = error;
            boolean requeue;
            synchronized (this) {
                if (!isExecuting(id) || Thread.currentThread().isInterrupted()) return;
                boolean stopped = false;
                boolean recordingFailed = false;
                List<JSONObject> states = partProgress.get(id);
                for (int part = 0; part < errors.length; part++) {
                    if (errors[part] == null) continue;
                    if (states.get(part).optBoolean("stopped")) stopped = true;
                    else if (isRecording(states.get(part))) recordingFailed = true;
                }
                // Losing the network that it needs doesn't fail a download, which waits for the next one.
                // A live recording would start over, so it fails as it does without the requirement.
                requeue = stopped || downloadError != null && !recordingFailed &&
                    YtDlpAutomaticDownloads.requiresUnmetered(record, configuration) && !conditions.unmetered();
                startSaving(id);
            }
            Map<String, JSONObject> metadata = new HashMap<>();
            for (String line : completedOutput.toString().split("\n")) {
                JSONObject item = parseCompletedFile(line, fileLine);
                if (item != null) metadata.put(item.getString("path"), item);
            }
            List<File> completedFiles = YtDlpFiles.completedFiles(root);
            // The chat of a Twitch VOD last, so that it can't take the space the video needs
            boolean savesChat = savesTwitchChat(record.getJSONArray("args"));
            completedFiles.sort(Comparator.comparing(file -> file.getName().endsWith(CHAT_FILE_SUFFIX)));
            for (File completed : completedFiles) {
                if (!isExecuting(id)) return;
                boolean isChat = savesChat && completed.getName().endsWith(CHAT_FILE_SUFFIX);
                String source = completed.getAbsolutePath();
                // A playlist can fail after other entries finish. Export those entries,
                // but leave unfinished format fragments and sidecars for the retry.
                if (downloadError != null && !metadata.containsKey(source)) continue;
                JSONObject exports;
                JSONObject exported;
                synchronized (this) {
                    exports = record.optJSONObject("exports");
                    if (exports == null) { exports = new JSONObject(); record.put("exports", exports); }
                    exported = exports.optJSONObject(source);
                    if (exported == null) { exported = new JSONObject(); exports.put(source, exported); }
                }
                if (exported.optBoolean("completed") && YtDlpFiles.exists(context, exported.optString("uri"))) continue;
                synchronized (this) {
                    if (exported.optBoolean("completed")) {
                        String missing = exported.getString("uri");
                        JSONArray destinations = record.getJSONArray("destinations");
                        JSONArray files = record.getJSONArray("files");
                        for (int i = destinations.length() - 1; i >= 0; i--) {
                            if (missing.equals(destinations.getString(i))) destinations.remove(i);
                        }
                        for (int i = files.length() - 1; i >= 0; i--) {
                            if (missing.equals(files.getJSONObject(i).optString("path"))) files.remove(i);
                        }
                        record.put("sizeBytes", record.optLong("sizeBytes") - exported.getLong("sizeBytes"));
                        if (missing.equals(record.optString("chatFile"))) record.remove("chatFile");
                        if (missing.equals(record.optString("destination"))) {
                            record.put("destination", destinations.length() == 0 ? JSONObject.NULL : destinations.getString(destinations.length() - 1));
                        }
                        exported.put("completed", false);
                        saveExport(isChat);
                    }
                }
                JSONObject destinationRecord = exported;
                Uri destination;
                try {
                    destination = YtDlpFiles.export(context, root, completed, record.getString("folder"), exported.optString("uri"), uri -> {
                        synchronized (this) {
                            try { destinationRecord.put("uri", uri.toString()); saveExport(isChat); }
                            catch (Exception error) { throw new IllegalStateException(error); }
                        }
                    });
                } catch (IOException error) {
                    // The video downloads also without its chat
                    if (!isChat || error instanceof InterruptedIOException) throw error;
                    appendLog(id, "", "WARNING: The chat replay could not be saved to the download folder: " + error.getCause());
                    continue;
                }
                synchronized (this) {
                    exported.put("completed", true).put("sizeBytes", completed.length());
                    record.getJSONArray("destinations").put(destination.toString());
                    if (isChat) {
                        // Removing the download also deletes it, like its other files
                        record.put("chatFile", destination.toString());
                    } else {
                        record.put("destination", destination.toString());
                    }
                    record.put("sizeBytes", record.optLong("sizeBytes") + completed.length());
                    JSONObject item = metadata.get(completed.getAbsolutePath());
                    // yt-dlp only knows the title of the whole video
                    if (item != null && record.getJSONObject("retryPayload").has("chapter")) item.put("title", record.getString("title"));
                    if (item != null) record.getJSONArray("files").put(item.put("path", destination.toString()).put("extension", completed.getName().substring(completed.getName().lastIndexOf('.') + 1)).put("available", true));
                    saveExport(isChat);
                }
            }
            boolean finished;
            synchronized (this) {
                if (!isExecuting(id)) return;
                if (requeue) {
                    clearCurrentVideo(record);
                    record.put("live", false);
                    updateStatus(id, "queued", null);
                    refreshWaiting();
                    return;
                }
                String error = downloadError == null ? null
                    : downloadError.getMessage() == null ? downloadError.getClass().getSimpleName()
                    : downloadError.getMessage().isEmpty() ? "DOWNLOAD_STOPPED_UNEXPECTEDLY" : downloadError.getMessage();
                // yt-dlp skips playlist entries it cannot download, such as members-only
                // videos, but still exits with an error after downloading the others.
                boolean skippedPlaylistVideos = downloadError != null &&
                    record.getJSONObject("retryPayload").optBoolean("isPlaylist") && record.getJSONArray("destinations").length() > 0;
                finished = downloadError == null || skippedPlaylistVideos;
                if (finished) {
                    record.put("percent", 100);
                    if (record.getJSONArray("destinations").length() > 0) record.put("completedAt", System.currentTimeMillis());
                    updateStatus(id, record.getJSONArray("destinations").length() > 0 ? "completed" : "skipped",
                        skippedPlaylistVideos ? (errorLines.isEmpty() ? error : String.join("\n", errorLines)) : null);
                } else {
                    updateStatus(id, "failed", error);
                }
            }
            if (finished) YtDlpFiles.deleteTree(root);
        } catch (Exception error) {
            synchronized (this) {
                if (isExecuting(id)) updateStatus(id, "failed", error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage());
            }
        } finally {
            File discarded;
            synchronized (this) {
                discarded = moveCancelledStagingAside(id);
                threads.remove(id);
                running.remove(id);
                partProgress.remove(id);
                int[] claim = slots.remove(id);
                if (claim != null) releaseSlots(claim, true);
                notifyAll();
            }
            if (discarded != null) YtDlpFiles.deleteTree(discarded);
        }
    }

    /** Saves how far an export is. A chat comes last, and the download is saved again when it completes. */
    private void saveExport(boolean isChat) {
        try { save(); }
        catch (IllegalStateException error) {
            if (!isChat) throw error;
            Log.w("YtDlpDownloads", "Unable to save the export of a chat", error);
        }
    }

    /** Whether src/ytDlpArguments.js asked for the chat of a Twitch VOD */
    private static boolean savesTwitchChat(JSONArray args) {
        for (int i = 0; i < args.length(); i++) if (args.optString(i).startsWith("opentubextwitchchat:")) return true;
        return false;
    }

    /**
     * Lists a Twitch VOD that the user has on the device already, with its chat, as a
     * completed download, like addLocalTwitchVod in src/main/ytDlpDownloads.js. Its files stay
     * where they are, and the app keeps the permissions to read them as long as the entry.
     */
    synchronized long addLocalTwitchVod(Uri media, String extension, long sizeBytes, Uri chat, JSONObject vod) throws Exception {
        String videoId = vod.optString("videoId");
        if (!videoId.matches("\\d{1,20}")) throw new IllegalArgumentException("invalid-media-url");
        // Adding the same file again updates it, such as with another chat
        JSONObject previous = null;
        for (JSONObject record : records.values()) {
            if (record.optBoolean("imported") && record.optString("destination").equals(media.toString())) previous = record;
        }
        long id = previous == null ? ++counter : previous.getLong("id");
        String title = vod.optString("title");
        String mode = vod.optBoolean("audioOnly") ? "audio" : "video";
        JSONObject payload = new JSONObject().put("videoId", "").put("externalUrl", "https://www.twitch.tv/videos/" + videoId)
            .put("title", title).put("mode", mode);
        // A part of the video, such as a clip, whose chat starts later
        for (String key : asList("startTime", "endTime")) {
            payload.put(key, parseDownloadTimestamp(vod.optString(key)) == null ? "" : vod.optString(key));
        }
        JSONObject file = new JSONObject().put("videoId", videoId).put("path", media.toString()).put("title", title)
            .put("author", vod.optString("author")).put("extension", extension).put("available", true);
        for (String key : asList("duration", "width", "height")) {
            if (vod.optDouble(key) > 0) file.put(key, vod.get(key));
        }
        JSONObject record = new JSONObject().put("id", id).put("imported", true).put("retryPayload", payload)
            .put("title", title).put("mode", mode).put("status", "completed").put("started", true).put("percent", 100)
            .put("queuePosition", id).put("completedAt", System.currentTimeMillis()).put("sizeBytes", sizeBytes)
            .put("destination", media.toString()).put("destinations", new JSONArray().put(media.toString()))
            .put("files", new JSONArray().put(file)).put("chatFile", chat.toString()).put("errorMessage", JSONObject.NULL);
        for (String key : asList("videoId", "playlistId", "playlistKey", "thumbnail", "template")) record.put(key, "");
        try {
            for (String path : importedFiles(record)) {
                context.getContentResolver().takePersistableUriPermission(Uri.parse(path), Intent.FLAG_GRANT_READ_URI_PERMISSION);
            }
            records.put(id, record);
            save();
        } catch (Exception error) {
            if (previous == null) records.remove(id);
            else records.put(id, previous);
            releaseImportedFiles(importedFiles(record));
            throw error;
        }
        if (previous != null) releaseImportedFiles(importedFiles(previous));
        publish(record);
        return id;
    }

    /**
     * Lists the downloads of another app, like addImportedDownloads in src/main/ytDlpDownloads.js.
     * Those without a file are canceled ones, so that the user can download them again.
     * @param files the ones in the folders that the user picked, by their path there
     * @param replacedIds entries of earlier imports that the new ones replace
     */
    synchronized JSONObject importDownloads(JSONArray downloads, Map<String, ImportedFile> files, JSONArray replacedIds) throws Exception {
        List<JSONObject> added = new ArrayList<>();
        Set<Uri> folders = new HashSet<>();
        for (int i = 0; i < downloads.length(); i++) {
            JSONObject download = downloads.getJSONObject(i);
            String videoId = download.optString("videoId");
            String mode = "audio".equals(download.optString("mode")) ? "audio" : "video";
            long id = ++counter;
            JSONObject payload = new JSONObject();
            JSONObject record = new JSONObject();
            for (String key : asList("videoId", "title", "thumbnail")) {
                payload.put(key, download.optString(key));
                record.put(key, download.optString(key));
            }
            if (videoId.isEmpty()) payload.put("externalUrl", download.getString("externalUrl"));
            JSONArray destinations = new JSONArray();
            JSONArray media = new JSONArray();
            long size = 0;
            JSONArray paths = download.getJSONArray("files");
            for (int n = 0; n < paths.length(); n++) {
                ImportedFile file = files.get(paths.getString(n));
                if (file == null) continue;
                destinations.put(file.uri.toString());
                folders.add(folderOf(file.uri));
                size += file.size;
                JSONObject item = new JSONObject().put("videoId", videoId).put("path", file.uri.toString()).put("name", file.name).put("title", download.optString("title"))
                    .put("author", download.optString("author")).put("extension", file.extension).put("available", true);
                if (download.optDouble("duration") > 0) item.put("duration", download.get("duration"));
                media.put(item);
            }
            boolean hasFiles = media.length() > 0;
            for (String key : asList("playlistId", "playlistKey", "template")) record.put(key, "");
            record.put("id", id).put("imported", true).put("retryPayload", payload.put("mode", mode)).put("mode", mode)
                .put("status", hasFiles ? "completed" : "cancelled").put("started", hasFiles).put("percent", hasFiles ? 100 : 0)
                .put("queuePosition", id).put("destinations", destinations).put("files", media).put("errorMessage", JSONObject.NULL);
            if (hasFiles) {
                long completedAt = download.optLong("completedAt");
                record.put("destination", destinations.getString(0)).put("sizeBytes", size)
                    .put("completedAt", completedAt > 0 ? completedAt : System.currentTimeMillis());
            }
            added.add(record);
        }
        Map<Long, JSONObject> previous = new LinkedHashMap<>(records);
        JSONArray removedIds = new JSONArray();
        for (int i = 0; i < replacedIds.length(); i++) {
            long id = replacedIds.getLong(i);
            JSONObject record = records.get(id);
            // One that was retried meanwhile, or got a chat and is now a saved Twitch VOD, stays
            if (record == null || !record.optBoolean("imported") || record.has("chatFile")) continue;
            records.remove(id);
            removedIds.put(id);
        }
        for (JSONObject record : added) records.put(record.getLong("id"), record);
        try {
            for (Uri folder : folders) context.getContentResolver().takePersistableUriPermission(folder, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            save();
        } catch (IllegalStateException | SecurityException error) {
            records.clear();
            records.putAll(previous);
            releaseImportedFolders();
            throw error;
        }
        releaseImportedFolders();
        JSONArray ids = new JSONArray();
        for (JSONObject record : added) {
            ids.put(record.getLong("id"));
            publish(record);
        }
        return new JSONObject().put("ids", ids).put("removedIds", removedIds);
    }

    /** The files of a record that the user added, which the app keeps a permission for. */
    private static List<String> importedFiles(JSONObject record) {
        return record.optBoolean("imported") ? asList(record.optString("destination"), record.optString("chatFile")) : List.of();
    }

    /**
     * Gives up the permissions for the files and folders of other apps that neither a record, once
     * it is saved, nor {@link LocalFiles} uses. The app may write to its other folders.
     */
    synchronized void releaseUnused(Set<Uri> uris) {
        Set<Uri> unused = new HashSet<>(uris);
        for (JSONObject record : records.values()) {
            if (unused.isEmpty()) return;
            for (String file : importedFiles(record)) unused.remove(Uri.parse(file));
            JSONArray destinations = record.optJSONArray("destinations");
            for (int i = 0; destinations != null && i < destinations.length(); i++) {
                Uri file = Uri.parse(destinations.optString(i));
                if (DocumentsContract.isTreeUri(file)) unused.remove(folderOf(file));
            }
        }
        for (UriPermission permission : context.getContentResolver().getPersistedUriPermissions()) {
            if (unused.contains(permission.getUri()) && !permission.isWritePermission()) LocalFiles.get(context).releaseAccess(permission.getUri());
        }
    }

    private void releaseImportedFiles(List<String> files) {
        Set<Uri> uris = new HashSet<>();
        for (String file : files) uris.add(Uri.parse(file));
        releaseUnused(uris);
    }

    private static Uri folderOf(Uri file) {
        return DocumentsContract.buildTreeDocumentUri(file.getAuthority(), DocumentsContract.getTreeDocumentId(file));
    }

    private void releaseImportedFolders() {
        Set<Uri> folders = new HashSet<>();
        for (UriPermission permission : context.getContentResolver().getPersistedUriPermissions()) {
            if (DocumentsContract.isTreeUri(permission.getUri())) folders.add(permission.getUri());
        }
        releaseUnused(folders);
    }

    /**
     * Moves a download's partial files aside, so a retry that starts meanwhile
     * cannot use them, and returns where they are now for deletion outside the
     * lock. Returns null when there are none.
     */
    private File moveStagingAside(long id) {
        File root = new File(staging, Long.toString(id));
        if (!root.exists()) return null;
        File discarded = new File(staging, DISCARDED_PREFIX + id + "-" + System.nanoTime());
        if (root.renameTo(discarded)) return discarded;
        // Without the move, delete them while no retry can start.
        YtDlpFiles.deleteTree(root);
        return null;
    }

    /**
     * Deletes the partial files no download can continue from: those of canceled,
     * finished and removed downloads, and with {@code failed} also those of failed
     * downloads, whose retry then starts over. Queued, paused and running downloads
     * keep theirs. Returns whether every one of them is gone.
     */
    boolean deletePartialFiles(boolean failed) {
        List<File> discarded = new ArrayList<>();
        boolean deleted = true;
        synchronized (this) {
            File[] entries = staging.listFiles();
            // A directory that cannot be listed may still hold some.
            if (entries == null) return !staging.exists();
            for (File entry : entries) {
                String name = entry.getName();
                if (name.startsWith(DISCARDED_PREFIX)) {
                    discarded.add(entry);
                    continue;
                }
                long id;
                try { id = Long.parseLong(name); }
                catch (NumberFormatException error) { continue; }
                if (running.contains(id)) continue;
                JSONObject record = records.get(id);
                String status = record == null ? "" : record.optString("status");
                if (ACTIVE.contains(status) || (status.equals("failed") && !failed)) continue;
                File moved = moveStagingAside(id);
                if (moved != null) discarded.add(moved);
                else deleted &= !entry.exists();
            }
        }
        for (File entry : discarded) {
            YtDlpFiles.deleteTree(entry);
            deleted &= !entry.exists();
        }
        return deleted;
    }

    /** Waits for every part, and stops them first when the download is interrupted. */
    private static void joinAll(List<Thread> helpers) throws InterruptedException {
        try {
            for (Thread helper : helpers) helper.join();
        } catch (InterruptedException interrupted) {
            for (Thread helper : helpers) helper.interrupt();
            for (Thread helper : helpers) {
                while (helper.isAlive()) {
                    try { helper.join(); } catch (InterruptedException ignored) { /* Keep waiting for the part to stop. */ }
                }
            }
            throw interrupted;
        }
    }

    /**
     * Splits a download into the arguments of up to {@code count} yt-dlp processes,
     * like splitDownloadArguments in src/ytDlpArguments.js. The renderer limits the
     * count to the parts a playlist and its custom arguments allow.
     */
    static List<List<String>> splitArguments(List<String> args, JSONObject payload, int count) {
        JSONArray videoIds = payload.optJSONArray("videoIds");
        int videos = videoIds == null ? 0 : videoIds.length();
        List<String> shared = args.subList(0, args.size() - Math.max(1, videos));
        List<String> urls = args.subList(shared.size(), args.size());
        int parts = !payload.optBoolean("isPlaylist") ? 1 : videos > 0 ? Math.min(count, videos) : count;
        List<List<String>> result = new ArrayList<>();
        for (int index = 0; index < parts; index++) {
            List<String> part = new ArrayList<>(shared);
            if (parts == 1) {
                part.addAll(urls);
            } else if (videos == 0) {
                // Every part takes every `parts`th entry, so entries keep their playlist index.
                part.addAll(asList("--playlist-items", (index + 1) + "::" + parts));
                part.addAll(urls);
            } else {
                // Consecutive videos keep their autonumbers in playlist order.
                int start = index * urls.size() / parts;
                part.addAll(asList("--autonumber-start", String.valueOf(start + 1)));
                part.addAll(urls.subList(start, (index + 1) * urls.size() / parts));
            }
            result.add(part);
        }
        return result;
    }

    private static final Pattern SPEED = Pattern.compile("^(\\d+(?:\\.\\d+)?)(B|KiB|MiB|GiB|TiB)/s$");
    private static final List<String> SPEED_UNITS = asList("B", "KiB", "MiB", "GiB", "TiB");

    /** Adds speeds in yt-dlp's format, such as {@code 2.50MiB/s}, or returns JSONObject.NULL when none is known. */
    static Object combineSpeeds(List<String> speeds) {
        double total = -1;
        for (String speed : speeds) {
            var match = SPEED.matcher(speed.trim());
            if (match.matches()) total = Math.max(total, 0) + Double.parseDouble(match.group(1)) * Math.pow(1024, SPEED_UNITS.indexOf(match.group(2)));
        }
        if (total < 0) return JSONObject.NULL;
        int exponent = total < 1 ? 0 : Math.min(SPEED_UNITS.size() - 1, (int) Math.floor(Math.log(total) / Math.log(1024)));
        return String.format(Locale.ROOT, "%.2f%s/s", total / Math.pow(1024, exponent), SPEED_UNITS.get(exponent));
    }

    private static int partPosition(JSONObject part, JSONArray videoIds) {
        int index = part.optInt("playlistIndex", 0);
        if (index > 0) return index;
        String videoId = part.optString("currentVideoId", "");
        for (int i = 0; videoIds != null && !videoId.isEmpty() && i < videoIds.length(); i++) {
            if (videoId.equals(videoIds.optString(i))) return i + 1;
        }
        return Integer.MAX_VALUE;
    }

    /** 2: recording a live stream, 1: processing one, 0: a regular video */
    private static int liveRank(JSONObject part) {
        return !part.optBoolean("live") ? 0 : part.optString("status").equals("downloading") ? 2 : 1;
    }

    /**
     * Shows the earliest video still in progress, with the speed of all parts. A live recording
     * comes first, so the row offers to stop it instead of pausing it. A split playlist also
     * lists the video of every part, like showProgress in src/main/ytDlpDownloads.js.
     */
    static void showProgress(JSONObject record, List<JSONObject> parts, JSONArray videoIds) throws org.json.JSONException {
        // A stop request changes the phase without a line from yt-dlp
        for (JSONObject part : parts) markStage(part);
        JSONObject shown = null;
        List<String> speeds = new ArrayList<>();
        List<JSONObject> active = new ArrayList<>();
        for (JSONObject part : parts) {
            if (part.optBoolean("done")) continue;
            if (part.has("currentVideoId")) active.add(part);
            if (!part.isNull("speed")) speeds.add(part.optString("speed"));
            if (shown == null || liveRank(part) > liveRank(shown)
                || liveRank(part) == liveRank(shown) && partPosition(part, videoIds) < partPosition(shown, videoIds)) shown = part;
        }
        if (shown == null) shown = parts.get(0);
        Object combinedSpeed = parts.size() > 1 ? combineSpeeds(speeds) : JSONObject.NULL;
        Object shownSpeed = shown.isNull("speed") ? JSONObject.NULL : shown.get("speed");
        record.put("status", shown.optString("status", "preparing")).put("percent", shown.optDouble("percent", 0))
            .put("eta", shown.isNull("eta") ? JSONObject.NULL : shown.get("eta"))
            .put("speed", !JSONObject.NULL.equals(combinedSpeed) ? combinedSpeed : shownSpeed);
        if (shown.has("currentVideoId")) {
            for (String key : asList("currentVideoId", "currentTitle", "playlistIndex", "playlistCount")) record.put(key, shown.opt(key));
        }
        record.put("live", shown.optBoolean("live"));
        for (String key : ACTIVITY_KEYS) {
            if (shown.has(key)) record.put(key, shown.get(key));
            else record.remove(key);
        }
        if (parts.size() > 1) {
            active.sort(Comparator.comparingInt(part -> partPosition(part, videoIds)));
            JSONArray activeVideos = new JSONArray();
            for (JSONObject part : active) {
                JSONObject video = new JSONObject().put("videoId", part.optString("currentVideoId"))
                    .put("title", part.optString("currentTitle")).put("playlistIndex", part.opt("playlistIndex"))
                    .put("status", part.optString("status", "preparing")).put("percent", part.optDouble("percent", 0))
                    .put("live", part.optBoolean("live"));
                if (part.has("step")) video.put("step", part.optString("step"));
                activeVideos.put(video);
            }
            record.put("activeVideos", activeVideos);
        }
        for (String key : asList("recordedSeconds", "recordedBytes")) {
            if (shown.has(key)) record.put(key, shown.get(key));
            else record.remove(key);
        }
    }

    private synchronized void finishPart(long id, int part) {
        List<JSONObject> parts = partProgress.get(id);
        if (parts == null) return;
        try {
            parts.get(part).put("done", true);
            if (parts.size() == 1 || !isExecuting(id)) return;
            JSONObject record = records.get(id);
            showProgress(record, parts, record.getJSONObject("retryPayload").optJSONArray("videoIds"));
            publish(record);
        } catch (Exception error) { Log.w("OpenTubeXYtDlp", "Invalid download progress", error); }
    }

    private synchronized boolean isExecuting(long id) {
        JSONObject record = records.get(id);
        return record != null && asList("preparing", "downloading", "processing").contains(record.optString("status"));
    }

    private synchronized void publishPending(long id) {
        pendingPublishes.remove(id);
        if (!isExecuting(id)) return;
        try {
            JSONObject record = records.get(id);
            record.put("lastProgress", System.currentTimeMillis());
            publish(record);
        } catch (Exception error) { Log.w("OpenTubeXYtDlp", "Invalid download progress", error); }
    }

    private synchronized void progress(long id, int part, String lines, String liveLine) {
        JSONObject record = records.get(id);
        List<JSONObject> parts = partProgress.get(id);
        if (!isExecuting(id) || parts == null) return;
        try {
            String previousStatus = record.optString("status");
            String previousStep = record.optString("step", null);
            JSONObject payload = record.optJSONObject("retryPayload");
            for (String line : lines.split("\n")) updateProgress(parts.get(part), line, payload, liveLine);
            showProgress(record, parts, payload != null ? payload.optJSONArray("videoIds") : null);
            long now = System.currentTimeMillis();
            long sinceLast = now - record.optLong("lastProgress");
            if (!previousStatus.equals(record.optString("status")) || !Objects.equals(previousStep, record.optString("step", null)) || sinceLast >= 500) {
                record.put("lastProgress", now);
                publish(record);
            } else if (pendingPublishes.add(id)) {
                // A line that yt-dlp follows with a long silence, such as the start of a
                // conversion, still reaches the row.
                DELAYED_PUBLISHES.schedule(() -> publishPending(id), 500 - sinceLast, java.util.concurrent.TimeUnit.MILLISECONDS);
            }
        } catch (Exception error) { Log.w("OpenTubeXYtDlp", "Invalid download progress", error); }
    }

    private static Double parseDownloadTimestamp(String value) {
        if (value == null || !DOWNLOAD_TIME.matcher(value).matches()) return null;
        double total = 0;
        for (String segment : value.split(":")) total = total * 60 + Double.parseDouble(segment);
        return total;
    }

    private static Double expectedDownloadDuration(JSONObject payload, Double videoDuration) {
        Double duration = videoDuration != null && Double.isFinite(videoDuration) && videoDuration > 0 ? videoDuration : null;
        if (payload == null || "subtitles".equals(payload.optString("mode"))) return duration;
        Double start = parseDownloadTimestamp(payload.isNull("startTime") ? null : payload.optString("startTime", null));
        Double end = parseDownloadTimestamp(payload.isNull("endTime") ? null : payload.optString("endTime", null));
        if (start == null && end == null) return duration;
        double effectiveStart = start != null ? start : 0;
        Double effectiveEnd;
        if (end == null) effectiveEnd = duration;
        else if (duration == null) effectiveEnd = end;
        else effectiveEnd = Math.min(end, duration);
        if (effectiveEnd == null || effectiveEnd <= effectiveStart) return null;
        return effectiveEnd - effectiveStart;
    }

    static Object formatDownloadEta(double seconds) {
        if (!Double.isFinite(seconds) || seconds < 0) return JSONObject.NULL;
        long total = Math.round(seconds);
        long hours = total / 3600;
        long minutes = (total % 3600) / 60;
        long secs = total % 60;
        return hours > 0
            ? String.format(Locale.ROOT, "%02d:%02d:%02d", hours, minutes, secs)
            : String.format(Locale.ROOT, "%02d:%02d", minutes, secs);
    }

    /** @param liveLine the prefix of the download's live line, see {@link #liveLinePrefix} */
    static void updateProgress(JSONObject record, String line, JSONObject payload, String liveLine) throws org.json.JSONException {
        // What yt-dlp prints besides its progress shows what it is doing meanwhile,
        // such as extracting, solving a challenge, waiting, or retrying.
        if (isOutputLine(line)) {
            record.put("output", cleanOutputLine(line, MAX_OUTPUT_LINE_LENGTH));
            // The next video of a playlist starts while the row still shows the previous one's processing
            if (EXTRACTION_START.matcher(line).find() && !record.optString("status").equals("downloading")) {
                record.put("status", "preparing").put("percent", 0).put("speed", JSONObject.NULL).put("eta", JSONObject.NULL);
                record.remove("step");
            }
        }
        updateLine(record, line, payload, liveLine);
        markStage(record);
    }

    /** Lines yt-dlp prints besides its progress reports and this app's sentinels */
    static boolean isOutputLine(String line) {
        return !line.trim().isEmpty() && !line.startsWith("__OPENTUBEX_") && !FFMPEG_PROGRESS_LINE.matcher(line).find()
            && !PROGRESS.matcher(line).find();
    }

    /** Strips terminal control characters, such as the colors of a custom --color always. */
    static String cleanOutputLine(String line, int maxLength) {
        String cleaned = CONTROL_SEQUENCES.matcher(line).replaceAll("").replaceAll("\\s+$", "");
        return cleaned.length() > maxLength ? cleaned.substring(0, maxLength - 1) + "…" : cleaned;
    }

    /** Which stream of a merged format yt-dlp downloads, like downloadedStream in src/main/downloadQueue.js */
    static String downloadedStream(String videoCodec, String audioCodec) {
        String video = videoCodec == null ? "" : videoCodec.trim();
        String audio = audioCodec == null ? "" : audioCodec.trim();
        boolean hasVideo = !video.isEmpty() && !video.equals("none") && !video.equals("NA");
        boolean hasAudio = !audio.isEmpty() && !audio.equals("none") && !audio.equals("NA");
        if (video.equals("none") && hasAudio) return "audio";
        if (audio.equals("none") && hasVideo) return "video";
        return null;
    }

    /** Restarts the time a part shows next to its phase whenever the phase or its step changes. */
    private static void markStage(JSONObject part) throws org.json.JSONException {
        String stage = part.optString("status", "preparing") + (part.has("step") ? ":" + part.optString("step") : "");
        if (stage.equals(part.optString("stage", null))) return;
        part.put("stage", stage).put("stepStartedAt", System.currentTimeMillis());
    }

    private static void clearActivity(JSONObject record) {
        for (String key : ACTIVITY_KEYS) record.remove(key);
    }

    private static void updateLine(JSONObject record, String line, JSONObject payload, String liveLine) throws org.json.JSONException {
        if (line.startsWith("__OPENTUBEX_LIVE_")) {
            if (liveLine == null || !line.startsWith(liveLine)) return;
            String[] fields = line.substring(liveLine.length()).split("\t", 2);
            record.put("live", fields[0].equals("True"));
            if (fields.length > 1 && !fields[1].isEmpty()) {
                try {
                    double duration = Double.parseDouble(fields[1]);
                    if (Double.isFinite(duration) && duration > 0) record.put("videoDuration", duration);
                    else record.remove("videoDuration");
                } catch (NumberFormatException ignored) { record.remove("videoDuration"); }
            } else {
                record.remove("videoDuration");
            }
            return;
        }
        var ffmpegProgress = FFMPEG_PROGRESS.matcher(line);
        if (ffmpegProgress.matches()) {
            String key = ffmpegProgress.group(1);
            String value = ffmpegProgress.group(2);
            if (record.optBoolean("live")) {
                if (record.has("stopping")) {
                    // FFmpeg reports progress once more after a stop request, which already shows processing.
                    // One that still reports after that kept recording, so show that again.
                    if (System.currentTimeMillis() - record.optLong("stopping") < STOP_UNANSWERED_MS) return;
                    record.remove("stopping");
                }
                if (key.equals("out_time_us") && value.matches("\\d{1,15}")) record.put("recordedSeconds", Long.parseLong(value) / 1_000_000.0);
                else if (key.equals("total_size") && value.matches("\\d{1,18}")) record.put("recordedBytes", Long.parseLong(value));
                else if (key.equals("progress") && value.equals("continue")) {
                    record.put("status", "downloading").put("percent", 0).put("speed", JSONObject.NULL).put("eta", JSONObject.NULL);
                    record.remove("step");
                    record.remove("output");
                }
                return;
            }
            if (key.equals("out_time_us") && value.matches("\\d{1,15}")) {
                record.put("ffmpegOutTimeSeconds", Long.parseLong(value) / 1_000_000.0);
            } else if (key.equals("speed")) {
                var speedMatch = FFMPEG_SPEED.matcher(value);
                double factor = speedMatch.matches() ? Double.parseDouble(speedMatch.group(1)) : 0;
                if (Double.isFinite(factor) && factor > 0) record.put("ffmpegSpeedFactor", factor).put("ffmpegSpeed", value);
                else { record.remove("ffmpegSpeedFactor"); record.remove("ffmpegSpeed"); }
            } else if (key.equals("progress") && value.equals("continue")) {
                Double videoDuration = record.has("videoDuration") ? record.optDouble("videoDuration") : null;
                Double duration = expectedDownloadDuration(payload, videoDuration);
                double percent = 0;
                Object eta = JSONObject.NULL;
                if (duration != null && record.has("ffmpegOutTimeSeconds")) {
                    double outTime = record.optDouble("ffmpegOutTimeSeconds");
                    percent = Math.min(100, Math.max(0, (outTime / duration) * 100));
                    if (record.has("ffmpegSpeedFactor")) {
                        eta = formatDownloadEta(Math.max(0, duration - outTime) / record.optDouble("ffmpegSpeedFactor"));
                    }
                }
                record.put("status", "downloading").put("percent", percent)
                    .put("speed", record.has("ffmpegSpeed") ? record.optString("ffmpegSpeed") : JSONObject.NULL)
                    .put("eta", eta);
                record.remove("step");
                record.remove("output");
            } else if (key.equals("progress") && value.equals("end")) {
                record.put("status", "processing").put("percent", 0).put("speed", JSONObject.NULL).put("eta", JSONObject.NULL);
                record.remove("step");
            }
            return;
        }
        if (line.startsWith("__OPENTUBEX_PREPARING__:")) {
            String[] fields = line.substring("__OPENTUBEX_PREPARING__:".length()).split("\t", 4);
            Object title = null;
            try { title = fields.length > 3 ? new org.json.JSONTokener(fields[3]).nextValue() : null; } catch (org.json.JSONException ignored) { }
            record.put("currentVideoId", fields[0].matches("[\\w-]{11}") ? fields[0] : "")
                .put("currentTitle", title instanceof String ? ((String) title).substring(0, Math.min(255, ((String) title).length())) : "")
                .put("playlistIndex", positiveInteger(fields, 1)).put("playlistCount", positiveInteger(fields, 2));
            // The next line reports whether this video is live and its duration
            record.put("live", false);
            for (String key : asList("videoDuration", "ffmpegOutTimeSeconds", "ffmpegSpeedFactor", "ffmpegSpeed", "recordedSeconds", "recordedBytes", "stopping")) record.remove(key);
        }
        // Downloads queued before an update keep the arguments without the post-processor's name
        boolean processing = line.startsWith(PROCESSING_PREFIX) || line.equals("__OPENTUBEX_PROCESSING__");
        if (line.startsWith("__OPENTUBEX_PREPARING__:") || processing || line.startsWith("__OPENTUBEX_DOWNLOAD__:finished")) {
            String[] fields = line.startsWith(PROCESSING_PREFIX) ? line.substring(PROCESSING_PREFIX.length()).split("\t") : new String[] {""};
            String postprocessor = fields[0];
            // Only saving the chat of a Twitch VOD says how far it is
            double percent = 0;
            try { if (fields.length > 2) percent = Math.min(100, Math.max(0, Double.parseDouble(fields[2]))); }
            catch (NumberFormatException ignored) { }
            record.put("status", line.startsWith("__OPENTUBEX_PREPARING__:") ? "preparing" : "processing")
                .put("percent", percent).put("speed", JSONObject.NULL).put("eta", JSONObject.NULL);
            if (POSTPROCESSOR_NAME.matcher(postprocessor).matches()) record.put("step", postprocessor);
            else record.remove("step");
            record.remove("output");
            return;
        }
        if (line.startsWith("__OPENTUBEX_DOWNLOAD__:downloading\t")) {
            String[] fields = line.split("\t", -1);
            double percent = 0;
            try { percent = Double.parseDouble(fields[1].trim().replace("%", "")); } catch (NumberFormatException ignored) { }
            record.put("status", "downloading").put("percent", percent)
                .put("speed", fields[2].trim().matches("Unknown.*|NA") ? JSONObject.NULL : fields[2].trim())
                .put("eta", fields[3].trim().matches("Unknown.*|NA") ? JSONObject.NULL : fields[3].trim());
            String step = downloadedStream(fields.length > 4 ? fields[4] : null, fields.length > 5 ? fields[5] : null);
            if (step == null) record.remove("step");
            else record.put("step", step);
            record.remove("output");
            return;
        }
        var match = PROGRESS.matcher(line);
        if (match.find()) {
            record.remove("step");
            record.remove("output");
            record.put("percent", Double.parseDouble(match.group(1))).put("speed", match.group(2)).put("eta", match.group(3));
            record.put("status", Double.parseDouble(match.group(1)) == 100 && line.contains(" in ") ? "processing" : "downloading");
        } else if (line.startsWith("[Merger]") || line.startsWith("[ExtractAudio]")) record.put("status", "processing");
    }

    // A requeued record must not show the video its previous run stopped at.
    private static void clearCurrentVideo(JSONObject record) {
        for (String key : asList("currentVideoId", "currentTitle", "playlistIndex", "playlistCount", "activeVideos")) record.remove(key);
    }

    private static Object positiveInteger(String[] fields, int index) {
        try {
            int value = fields.length > index ? Integer.parseInt(fields[index]) : 0;
            return value > 0 ? value : JSONObject.NULL;
        } catch (NumberFormatException ignored) { return JSONObject.NULL; }
    }

    /** yt-dlp has finished, and the files are copied into the chosen folder */
    private void startSaving(long id) throws Exception {
        partProgress.remove(id);
        JSONObject record = records.get(id);
        record.put("step", "Save").put("stepStartedAt", System.currentTimeMillis());
        record.remove("output");
        updateStatus(id, "processing", null);
    }

    private void startLog(long id) {
        synchronized (logs) {
            logs.remove(id);
            logs.put(id, new ArrayDeque<>());
            Iterator<Long> oldest = logs.keySet().iterator();
            while (logs.size() > MAX_LOGGED_DOWNLOADS && oldest.hasNext()) {
                oldest.next();
                oldest.remove();
            }
        }
    }

    /** Keeps what yt-dlp prints for the log, without the progress reports that the row shows. */
    private void appendLog(long id, String prefix, String lines) {
        for (String line : lines.split("\n")) {
            if (!isOutputLine(line)) continue;
            String cleaned = cleanOutputLine(prefix + line, MAX_LOG_LINE_LENGTH);
            synchronized (logs) {
                ArrayDeque<String> log = logs.get(id);
                if (log == null) return;
                log.add(cleaned);
                while (log.size() > MAX_LOG_LINES) log.removeFirst();
            }
        }
    }

    /** @return yt-dlp's output of the download's latest run, or null when this process has not run it */
    JSONArray log(long id) {
        synchronized (logs) {
            ArrayDeque<String> log = logs.get(id);
            return log == null ? null : new JSONArray(log);
        }
    }

    private synchronized void updateStatus(long id, String status, String error) {
        setStatus(id, status, error);
        JSONObject record = records.get(id);
        JSONObject notifications = configuration.optJSONObject("notifications");
        boolean enabled = notifications != null && !notifications.optString("mode", "off").equals("off");
        boolean notify = false;
        if (status.equals("completed")) {
            notify = enabled;
            record.remove("failureNotified");
        } else if (status.equals("failed") && enabled) {
            // Feed refreshes keep retrying a failed automatic download, which is no news each time.
            notify = !record.optBoolean("failureNotified");
            try { record.put("failureNotified", true); }
            catch (org.json.JSONException exception) { throw new IllegalStateException(exception); }
        }
        save();
        if (notify) UploadNotifications.deliverDownload(context, record, notifications);
    }

    /** The caller saves, so that one write can cover several downloads. */
    private void setStatus(long id, String status, String error) {
        try {
            JSONObject record = records.get(id);
            record.put("status", status).put("errorMessage", error == null ? JSONObject.NULL : error);
            if (!asList("preparing", "downloading", "processing").contains(status)) {
                record.remove("activeVideos");
                clearActivity(record);
            }
            publish(record);
        } catch (Exception exception) { throw new IllegalStateException(exception); }
    }

    // A paused live recording would miss the stream in the meantime and start over when resumed
    private static boolean isRecordingLive(JSONObject record) {
        return record.optBoolean("live") && asList("preparing", "downloading", "processing").contains(record.optString("status"));
    }

    /** Pauses or cancels active downloads. Their new status is saved before any of them stops or loses its files. */
    private void pauseOrCancel(List<Long> ids, String status) {
        for (long id : ids) setStatus(id, status, null);
        try { save(); }
        finally {
            for (long id : ids) {
                YtDlpRuntime.cancel(id);
                Thread thread = threads.get(id);
                if (thread != null) thread.interrupt();
                // A running download deletes them once it has stopped.
                else if (!running.contains(id)) deleteCancelledStaging(id);
            }
        }
    }

    /**
     * A canceled download starts over when retried, so its partial files only take space. They
     * stay until the cancellation is saved, since a restarted app would continue the download.
     */
    private File moveCancelledStagingAside(long id) {
        JSONObject record = records.get(id);
        return !unsaved && record != null && record.optString("status").equals("cancelled") ? moveStagingAside(id) : null;
    }

    private void deleteCancelledStaging(long id) {
        File discarded = moveCancelledStagingAside(id);
        if (discarded != null) STAGING_CLEANUP.execute(() -> YtDlpFiles.deleteTree(discarded));
    }

    synchronized List<Long> activeIds() {
        List<Long> ids = new ArrayList<>();
        for (Map.Entry<Long, JSONObject> entry : records.entrySet()) {
            if (ACTIVE.contains(entry.getValue().optString("status"))) ids.add(entry.getKey());
        }
        return ids;
    }

    synchronized boolean control(long id, String action, int direction) throws Exception {
        JSONObject record = records.get(id);
        if (record == null) return false;
        String status = record.optString("status");
        boolean liveRecording = isRecordingLive(record);
        if (action.equals("stop") && liveRecording && status.equals("downloading")) {
            List<JSONObject> parts = partProgress.get(id);
            if (parts == null) return false;
            // Interrupted, yt-dlp keeps and processes what it has recorded of a live stream.
            // Other parts of a playlist download or process its other videos, which an interrupt would stop.
            boolean interrupted = false;
            for (int index = 0; index < parts.size(); index++) {
                JSONObject part = parts.get(index);
                if (!part.optBoolean("live") || !part.optString("status").equals("downloading") || part.optBoolean("done") || part.has("stopping")) continue;
                part.put("stopping", System.currentTimeMillis()).put("status", "processing");
                if (YtDlpRuntime.interrupt(id, index)) interrupted = true;
                else { part.remove("stopping"); part.put("status", "downloading"); }
            }
            if (!interrupted) return false;
            showProgress(record, parts, record.getJSONObject("retryPayload").optJSONArray("videoIds"));
            publish(record);
        } else if (action.equals("pause") && liveRecording) {
            return false;
        } else if ((action.equals("pause") || action.equals("cancel")) && ACTIVE.contains(status)) {
            pauseOrCancel(List.of(id), action.equals("pause") ? "paused" : "cancelled");
            return true;
        } else if (action.equals("resume") && status.equals("paused")) {
            setStatus(id, "queued", null);
        } else if (action.equals("move") && asList("queued", "paused").contains(status) && Math.abs(direction) == 1) {
            List<JSONObject> peers = records.values().stream().filter(r -> asList("queued", "paused").contains(r.optString("status")))
                .sorted(Comparator.comparingLong(r -> r.optLong("queuePosition"))).collect(java.util.stream.Collectors.toList());
            int index = peers.indexOf(record) + direction;
            if (index < 0 || index >= peers.size()) return false;
            JSONObject other = peers.get(index);
            long position = record.optLong("queuePosition");
            record.put("queuePosition", other.optLong("queuePosition"));
            other.put("queuePosition", position);
            publish(other);
            publish(record);
        } else return false;
        save();
        if (action.equals("resume")) wake();
        return true;
    }

    synchronized boolean queue(String action, JSONObject config) throws Exception {
        configure(config);
        if (action.equals("pause-all")) {
            paused = true;
            List<Long> ids = activeIds();
            // Live recordings keep running
            ids.removeIf(id -> isRecordingLive(records.get(id)));
            pauseOrCancel(ids, "paused");
            return true;
        } else if (action.equals("resume-all")) {
            paused = false;
            for (JSONObject record : records.values()) if (record.optString("status").equals("paused")) setStatus(record.getLong("id"), "queued", null);
        } else if (action.equals("retry-all")) {
            for (JSONObject record : records.values()) {
                if (!record.optString("status").equals("failed")) continue;
                clearCurrentVideo(record);
                record.remove("failureNotified");
                setStatus(record.getLong("id"), paused ? "paused" : "queued", null);
            }
        } else if (!action.equals("refresh")) return false;
        save();
        if (hasQueued()) wake();
        return true;
    }

    synchronized void cancelAll() throws Exception {
        List<Long> ids = activeIds();
        if (!ids.isEmpty()) pauseOrCancel(ids, "cancelled");
    }

    /** Cancels every download and waits a moment for the running ones to stop. Call off the main thread. */
    void cancelAllAndWait() throws Exception {
        cancelAll();
        for (int attempt = 0; attempt < 100; attempt++) {
            synchronized (this) {
                if (running.isEmpty()) return;
            }
            Thread.sleep(50);
        }
    }

    synchronized void stopRunning() {
        for (long id : new ArrayList<>(running)) {
            if (isExecuting(id)) updateStatus(id, "queued", null);
            YtDlpRuntime.cancel(id);
            Thread thread = threads.get(id);
            if (thread != null) thread.interrupt();
            else {
                running.remove(id);
                int[] claim = slots.remove(id);
                if (claim != null) releaseSlots(claim, true);
                // Its run never started, so the cancellation left its partial files to it.
                deleteCancelledStaging(id);
            }
        }
    }

    JSONArray list() throws Exception {
        return list((JSONArray) null);
    }

    /** @param ids the only downloads to list and to check the files of, or null for all */
    JSONArray list(JSONArray ids) throws Exception {
        return list(ids, path -> YtDlpFiles.exists(context, path));
    }

    JSONArray list(JSONArray ids, java.util.function.Predicate<String> exists) throws Exception {
        // Provider calls can block on removable or remote storage. They must not
        // hold the queue monitor needed by progress, pause and cancellation.
        Map<String, Boolean> availability = YtDlpDownloadAvailability.inspect(snapshots(ids), exists);
        JSONArray result = snapshots(ids);
        // Controls/progress may have changed records while inspection was running.
        YtDlpDownloadAvailability.annotate(result, availability);
        for (int i = 0; i < result.length(); i++) {
            JSONObject record = result.getJSONObject(i);
            if (!"completed".equals(record.optString("status")) || record.has("completedAt")) continue;
            JSONArray destinations = record.optJSONArray("destinations");
            long completedAt = 0;
            for (int j = 0; destinations != null && j < destinations.length(); j++) {
                DocumentFile document = DocumentFile.fromSingleUri(context, Uri.parse(destinations.getString(j)));
                if (document != null) completedAt = Math.max(completedAt, document.lastModified());
            }
            if (completedAt > 0) record.put("completedAt", completedAt);
        }
        return result;
    }

    private synchronized JSONArray snapshots(JSONArray ids) throws Exception {
        JSONArray result = new JSONArray();
        if (ids == null) {
            for (JSONObject record : records.values()) result.put(snapshot(record));
        } else {
            for (int i = 0; i < ids.length(); i++) {
                JSONObject record = records.get(ids.getLong(i));
                if (record != null) result.put(snapshot(record));
            }
        }
        return result;
    }

    synchronized JSONArray clear(JSONArray ids) throws Exception {
        Map<Long, JSONObject> previous = new LinkedHashMap<>(records);
        List<String> previousRemoved = new ArrayList<>(removedAutomatic);
        for (int i = 0; i < ids.length(); i++) {
            long id = ids.getLong(i);
            JSONObject record = records.get(id);
            if (record == null || ACTIVE.contains(record.optString("status")) || running.contains(id)) continue;
            records.remove(id);
            // Failed and canceled ones may be tried again, like before their removal
            if (record.optBoolean("automatic") && !asList("failed", "cancelled").contains(record.optString("status"))) {
                String videoId = record.optString("videoId");
                // Removed first, so that one that is already in the set becomes the newest
                removedAutomatic.remove(videoId);
                removedAutomatic.add(videoId);
                if (removedAutomatic.size() > MAX_REMOVED_AUTOMATIC) removedAutomatic.remove(removedAutomatic.iterator().next());
            }
        }
        try { save(); }
        catch (IllegalStateException error) {
            records.putAll(previous);
            removedAutomatic.clear();
            removedAutomatic.addAll(previousRemoved);
            throw error;
        }
        previous.keySet().removeAll(records.keySet());
        JSONArray removed = new JSONArray();
        List<String> releasedFiles = new ArrayList<>();
        for (Map.Entry<Long, JSONObject> entry : previous.entrySet()) {
            long id = entry.getKey();
            releasedFiles.addAll(importedFiles(entry.getValue()));
            synchronized (logs) { logs.remove(id); }
            File discarded = moveStagingAside(id);
            if (discarded != null) STAGING_CLEANUP.execute(() -> YtDlpFiles.deleteTree(discarded));
            removed.put(id);
        }
        releaseImportedFiles(releasedFiles);
        releaseImportedFolders();
        return removed;
    }

    Uri firstFile(long id) {
        for (String path : paths(id)) if (YtDlpFiles.exists(context, path)) return Uri.parse(path);
        return null;
    }

    List<Uri> existingFiles(long id) {
        List<Uri> files = new ArrayList<>();
        for (String path : paths(id)) if (YtDlpFiles.exists(context, path)) files.add(Uri.parse(path));
        return files;
    }

    /** The files that other apps get, without the chat of a Twitch VOD, which most of them can't open. */
    private Set<String> paths(long id) {
        Set<String> paths = new LinkedHashSet<>();
        synchronized (this) {
            JSONObject record = records.get(id);
            if (record == null) return paths;
            JSONArray media = record.optJSONArray("files");
            for (int i = 0; media != null && i < media.length(); i++) {
                paths.add(media.optJSONObject(i).optString("path"));
            }
            JSONArray destinations = record.optJSONArray("destinations");
            for (int i = 0; destinations != null && i < destinations.length(); i++) paths.add(destinations.optString(i));
            paths.remove(record.optString("chatFile"));
        }
        return paths;
    }

    /** Deletes downloads with their files, and returns the IDs of those whose files are all gone. */
    JSONArray remove(JSONArray ids) throws Exception {
        JSONArray deleted = new JSONArray();
        for (int i = 0; i < ids.length(); i++) {
            long id = ids.getLong(i);
            try {
                if (deleteFiles(id)) deleted.put(id);
            } catch (JSONException | RuntimeException error) {
                Log.w("YtDlpDownloads", "Could not delete the files of download " + id, error);
            }
        }
        return deleted.length() == 0 ? deleted : clear(deleted);
    }

    private synchronized boolean deleteFiles(long id) throws JSONException {
        JSONObject record = records.get(id);
        // The files the user added are theirs, so the list only forgets them
        if (record == null || record.optBoolean("imported") || ACTIVE.contains(record.optString("status")) || running.contains(id)) return false;
        JSONArray paths = record.getJSONArray("destinations");
        for (int i = 0; i < paths.length(); i++) {
            DocumentFile document = DocumentFile.fromSingleUri(context, Uri.parse(paths.getString(i)));
            if (document != null && document.exists() && !document.delete()) return false;
        }
        return true;
    }

    private JSONObject snapshot(JSONObject record) throws Exception {
        JSONObject copy = new JSONObject(record.toString());
        for (String key : asList("args", "partLimit", "folder", "lastProgress", "exports")) copy.remove(key);
        // Logs stay in memory, so downloads from before the app started have none
        synchronized (logs) {
            if (logs.containsKey(record.optLong("id"))) copy.put("hasLog", true);
        }
        return copy;
    }

    private void publish(JSONObject record) throws Exception {
        // Trying it again counts as a later download
        if (!ACTIVE.contains(record.optString("status"))) dismissed.remove(record.optLong("id"));
        if (listeners.isEmpty()) return;
        JSONObject copy = snapshot(record);
        for (Consumer<JSONObject> listener : listeners) listener.accept(copy);
    }

    private synchronized void save() {
        FileOutputStream output = null;
        try {
            JSONObject saved = new JSONObject().put("counter", counter).put("paused", paused)
                .put("configuration", configuration).put("concurrency", concurrency).put("bandwidth", bandwidth).put("records", new JSONArray(records.values()))
                .put("removedAutomatic", new JSONArray(removedAutomatic));
            output = file.startWrite();
            output.write(saved.toString().getBytes(StandardCharsets.UTF_8));
            file.finishWrite(output);
            savedAt = SystemClock.elapsedRealtime();
            unsaved = false;
        } catch (Exception error) {
            unsaved = true;
            if (output != null) file.failWrite(output);
            throw new IllegalStateException("Unable to save Android download history", error);
        }
    }
}
