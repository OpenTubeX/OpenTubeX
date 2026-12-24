package org.opentubex.app;

import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONArray;
import org.json.JSONObject;

/** Native SQLite for the library datastores, which keeps them out of WebView storage. */
@CapacitorPlugin(name = "LibraryDatabase")
public class LibraryDatabasePlugin extends Plugin {
    // Each database runs its statements in order on its own thread, off the
    // thread that serves other plugins. Separate databases share no
    // transactions, so startup can read history and playlists concurrently.
    // Every renderer in the process shares these threads, so the app's renderer
    // reads after the writes that the renderer syncing in the background queued.
    private static final Map<String, ExecutorService> EXECUTORS = new ConcurrentHashMap<>();
    private final Map<String, LibraryDatabase> databases = new ConcurrentHashMap<>();
    private final Set<String> used = new HashSet<>();

    private boolean destroyed;

    /** Calls can still arrive from the WebView after its activity destroyed this plugin. */
    private synchronized void run(PluginCall call, String name, Runnable task) {
        if (destroyed) {
            call.reject("Library database closed");
            return;
        }
        used.add(name);
        executor(name).execute(task);
    }

    private static ExecutorService executor(String name) {
        return EXECUTORS.computeIfAbsent(name, key -> {
            // Keep the per-database order, but let an idle database's thread exit.
            ThreadPoolExecutor executor = new ThreadPoolExecutor(1, 1, 30, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
            executor.allowCoreThreadTimeOut(true);
            return executor;
        });
    }

    // Small reads return inline over the bridge to avoid temp-file I/O, a local
    // HTTP fetch, and a release call. Large reads spill to a file in cache because
    // Capacitor's JSObject string escaping + evaluateJavascript is slower above ~128 KiB.
    private static final int INLINE_RESULT_LIMIT = 128 * 1024;
    // Prewarm the databases startup reads before showing the UI on their own
    // threads so settings, profiles, and initial history seed never wait on cold opens.
    private static final String[] PREWARM_DATABASES = {
        "settings", "profiles", "history"
    };
    // Pre-inspected in the background once startup prewarm finishes so
    // waitForDatastores() hits warm cache instead of blocking app.mount().
    private static final String[] SECONDARY_INSPECT_DATABASES = {
        "playlists", "watch-stats", "recommendations",
        "search-history", "tab-session", "live-reminders", "video-metadata-cache"
    };

    // Startup reads settings (without large seen-mark blobs or sync snapshot),
    // seen marks, and profiles first. Run those reads while WebView boots, and
    // hand them directly to JavaScript unless a write committed in between.
    private static final String PREFETCH_SETTINGS_SQL = "SELECT id, data, has_children, instr(data, '\"$$date\"') > 0 FROM docs WHERE id NOT IN (SELECT value FROM json_each(?))";
    private static final String PREFETCH_SETTINGS_PARAM = "[\"bounds\",\"syncServerSnapshot\",\"subscriptionSeenVideos\",\"subscriptionSeenPosts\"]";
    private static final String PREFETCH_SEEN_MARKS_SQL = "SELECT id, data, has_children, instr(data, '\"$$date\"') > 0 FROM docs WHERE id IN (SELECT value FROM json_each(?))";
    private static final String PREFETCH_SEEN_MARKS_PARAM = "[\"subscriptionSeenVideos\",\"subscriptionSeenPosts\"]";
    private static final String PREFETCH_PROFILES_SQL = "SELECT id, data, has_children, instr(data, '\"$$date\"') > 0 FROM docs";
    private static final int PREFETCH_DOCUMENT_COLUMN = 1;
    private static final int PREFETCH_DATE_COLUMN = 3;

    /** A read made before JavaScript asked for it, and the database state it saw. */
    private static final class Prefetched {
        final String sql;
        final String paramsJson;
        final InlineOrFileOutput output;
        final String stamp;

        Prefetched(String sql, String paramsJson, InlineOrFileOutput output, String stamp) {
            this.sql = sql;
            this.paramsJson = paramsJson;
            this.output = output;
            this.stamp = stamp;
        }

        void discard() {
            File file = output.spilledFile();
            if (file != null) file.delete();
        }
    }

    private static final class Inspected {
        final JSONObject info;
        final String stamp;

        Inspected(JSONObject info, String stamp) {
            this.info = info;
            this.stamp = stamp;
        }
    }

    // One prefix per process: every renderer's plugin instance shares the results
    // directory, so load() must only delete files left by earlier processes.
    private static final String sessionPrefix = UUID.randomUUID() + "-";
    // Startup reads consume prefetches within seconds; drop unused ones so they do
    // not hold memory or cache files for the whole session.
    private static final long PREFETCH_LIFETIME_MS = 60_000;
    private final Map<String, Prefetched> prefetched = new ConcurrentHashMap<>();
    private final Map<String, Inspected> inspected = new ConcurrentHashMap<>();

    private static String prefetchKey(String name, String sql, String paramsJson) {
        return name + "\0" + sql + "\0" + paramsJson;
    }

    private File results() {
        return new File(getContext().getCacheDir(), "library-results");
    }

    @Override
    public void load() {
        final boolean isMain = getActivity() instanceof MainActivity;
        final File resultsDir = results();
        final File dbDir = LibraryDatabase.directory(getContext());
        executor("_cleanup").execute(() -> {
            File[] stale = resultsDir.listFiles();
            if (stale != null) {
                for (File file : stale) {
                    if (!file.getName().startsWith(sessionPrefix)) file.delete();
                }
            }
        });
        synchronized (this) {
            if (destroyed) return;
            for (String name : PREWARM_DATABASES) {
                used.add(name);
                executor(name).execute(() -> {
                    if (!new File(dbDir, "library-" + name + ".sqlite").isFile()) return;
                    try {
                        LibraryDatabase db = database(name);
                        JSONObject info = db.inspect();
                        String stamp = db.changeStamp();
                        synchronized (this) {
                            if (!destroyed) inspected.put(name, new Inspected(info, stamp));
                        }
                        if (isMain && "settings".equals(name)) {
                            JSArray params = new JSArray();
                            params.put(PREFETCH_SETTINGS_PARAM);
                            prefetch(name, PREFETCH_SETTINGS_SQL, params);
                            JSArray seenParams = new JSArray();
                            seenParams.put(PREFETCH_SEEN_MARKS_PARAM);
                            prefetch(name, PREFETCH_SEEN_MARKS_SQL, seenParams);
                        } else if (isMain && "profiles".equals(name)) {
                            prefetch(name, PREFETCH_PROFILES_SQL, null);
                            preinspectSecondaryDatabases(dbDir);
                        }
                    } catch (Exception ignored) {
                        // Normal JS open will report any database error.
                    }
                });
            }
        }
    }

    private void preinspectSecondaryDatabases(File dbDir) {
        for (String name : SECONDARY_INSPECT_DATABASES) {
            // Queued under the lock, so a destroy queues its close after this inspection.
            synchronized (this) {
                if (destroyed) return;
                used.add(name);
                executor(name).execute(() -> {
                    if (!new File(dbDir, "library-" + name + ".sqlite").isFile()) return;
                    try {
                        LibraryDatabase db = database(name);
                        JSONObject info = db.inspect();
                        String stamp = db.changeStamp();
                        synchronized (this) {
                            if (!destroyed) inspected.put(name, new Inspected(info, stamp));
                        }
                    } catch (Exception ignored) {
                        // Normal JS open will report any database error.
                    }
                });
            }
        }
    }

    private static String normalizeParams(JSONArray params) {
        return params == null || params.length() == 0 ? "[]" : params.toString();
    }

    private void prefetch(String name, String sql, JSArray params) {
        InlineOrFileOutput output = new InlineOrFileOutput(results(), sessionPrefix);
        Prefetched read;
        String paramsJson = normalizeParams(params);
        try {
            try {
                database(name).query(sql, params, PREFETCH_DOCUMENT_COLUMN, PREFETCH_DATE_COLUMN, output);
            } finally {
                output.close();
            }
            // Materialize the UTF-8 String on the prefetch thread and release the raw byte buffer.
            output.inlineText();
            read = new Prefetched(sql, paramsJson, output, database(name).changeStamp());
        } catch (Exception error) {
            // The renderer's own read reports any error.
            File file = output.spilledFile();
            if (file != null) file.delete();
            return;
        }
        String key = prefetchKey(name, sql, paramsJson);
        synchronized (this) {
            if (destroyed) {
                read.discard();
                return;
            }
            prefetched.put(key, read);
        }
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            if (prefetched.remove(key, read)) read.discard();
        }, PREFETCH_LIFETIME_MS);
    }

    /** The prefetched result of this read, if the database has not changed since. */
    private Prefetched takePrefetched(String name, String sql, JSArray params, int documentColumn, int dateColumn) {
        if (documentColumn != PREFETCH_DOCUMENT_COLUMN || dateColumn != PREFETCH_DATE_COLUMN) return null;
        Prefetched read = prefetched.remove(prefetchKey(name, sql, normalizeParams(params)));
        if (read == null) return null;
        try {
            if (read.stamp.equals(database(name).changeStamp())) return read;
        } catch (RuntimeException error) {
            // Read again, which reports the error if it persists.
        }
        read.discard();
        return null;
    }

    private void discardPrefetched(String name) {
        String prefix = name + "\0";
        for (String key : prefetched.keySet()) {
            if (key.startsWith(prefix)) {
                Prefetched removed = prefetched.remove(key);
                if (removed != null) removed.discard();
            }
        }
    }

    /** Inspects multiple databases in parallel, reusing prewarmed schema and meta info. */
    @PluginMethod
    public void inspectAll(PluginCall call) {
        JSArray names = call.getArray("names");
        if (names == null || names.length() == 0) {
            JSObject result = new JSObject();
            result.put("results", new JSObject());
            call.resolve(result);
            return;
        }
        int total = names.length();
        Map<String, JSONObject> collected = new ConcurrentHashMap<>();
        AtomicInteger remaining = new AtomicInteger(total);
        AtomicBoolean failed = new AtomicBoolean(false);
        // Hold the lock so destroy cannot land mid-loop: run() rejects a destroyed
        // plugin's calls, and this call must be rejected only once.
        synchronized (this) {
            if (destroyed) {
                call.reject("Library database closed");
                return;
            }
            for (int index = 0; index < total; index++) {
                String name = names.optString(index, null);
                if (name == null) {
                    if (failed.compareAndSet(false, true)) call.reject("Missing database name");
                    return;
                }
                run(call, name, () -> {
                    if (failed.get()) return;
                    try {
                        LibraryDatabase db = database(name);
                        Inspected cached = inspected.remove(name);
                        JSONObject info;
                        if (cached != null && cached.stamp.equals(db.changeStamp())) {
                            info = cached.info;
                        } else {
                            info = db.inspect();
                        }
                        collected.put(name, info);
                        if (remaining.decrementAndGet() == 0 && !failed.get()) {
                            JSObject map = new JSObject();
                            for (Map.Entry<String, JSONObject> entry : collected.entrySet()) {
                                map.put(entry.getKey(), entry.getValue());
                            }
                            JSObject response = new JSObject();
                            response.put("results", map);
                            call.resolve(response);
                        }
                    } catch (Exception error) {
                        if (failed.compareAndSet(false, true)) {
                            call.reject(error.getMessage(), error);
                        }
                    }
                });
            }
        }
    }

    private LibraryDatabase database(String name) {
        return databases.computeIfAbsent(name, key -> new LibraryDatabase(LibraryDatabase.directory(getContext()), key));
    }

    /** Buffers small JSON results in memory and spills larger ones to a cache file. */
    private static final class InlineOrFileOutput extends OutputStream {
        private final File directory;
        private final String prefix;
        private ByteArrayOutputStream buffer = new ByteArrayOutputStream(16 * 1024);
        private String cachedInlineText;
        private boolean spilled;
        private File file;
        private OutputStream fileOutput;

        InlineOrFileOutput(File directory, String prefix) {
            this.directory = directory;
            this.prefix = prefix;
        }

        private void spill() throws IOException {
            if (!directory.isDirectory() && !directory.mkdirs()) {
                throw new IllegalStateException("Unable to create the library results directory");
            }
            file = new File(directory, prefix + UUID.randomUUID() + ".json");
            fileOutput = new BufferedOutputStream(new FileOutputStream(file), 64 * 1024);
            buffer.writeTo(fileOutput);
            buffer = null;
            spilled = true;
        }

        @Override
        public void write(int value) throws IOException {
            if (fileOutput == null && buffer.size() + 1 > INLINE_RESULT_LIMIT) spill();
            if (fileOutput != null) fileOutput.write(value);
            else buffer.write(value);
        }

        @Override
        public void write(byte[] bytes, int offset, int length) throws IOException {
            if (fileOutput == null && buffer.size() + length > INLINE_RESULT_LIMIT) spill();
            if (fileOutput != null) fileOutput.write(bytes, offset, length);
            else buffer.write(bytes, offset, length);
        }

        @Override
        public void flush() throws IOException {
            if (fileOutput != null) fileOutput.flush();
        }

        @Override
        public void close() throws IOException {
            if (fileOutput != null) fileOutput.close();
        }

        File spilledFile() {
            return file;
        }

        String inlineText() {
            if (spilled) return null;
            if (cachedInlineText == null) {
                if (buffer == null) return null;
                cachedInlineText = new String(buffer.toByteArray(), StandardCharsets.UTF_8);
                buffer = null;
            }
            return cachedInlineText;
        }
    }

    @PluginMethod
    public void execute(PluginCall call) {
        String name = call.getString("name");
        if (name == null) {
            call.reject("Missing database name");
            return;
        }
        JSArray statements = call.getArray("statements");
        boolean transaction = Boolean.TRUE.equals(call.getBoolean("transaction", false));
        run(call, name, () -> {
            try {
                if (statements == null) throw new IllegalArgumentException("Missing statements");
                inspected.remove(name);
                JSObject result = new JSObject();
                result.put("results", database(name).execute(statements, transaction));
                call.resolve(result);
            } catch (Exception error) {
                call.reject(error.getMessage(), error);
            }
        });
    }

    /**
     * Runs one read-only statement. Small results resolve inline; larger ones
     * are written to a file whose path resolves instead.
     */
    @PluginMethod
    public void query(PluginCall call) {
        String name = call.getString("name");
        if (name == null) {
            call.reject("Missing database name");
            return;
        }
        String sql = call.getString("sql");
        JSArray params = call.getArray("params");
        int documentColumn = call.getInt("documentColumn", -1);
        int dateColumn = call.getInt("dateColumn", -1);
        run(call, name, () -> {
            Prefetched read = takePrefetched(name, sql, params, documentColumn, dateColumn);
            InlineOrFileOutput output = read != null ? read.output : new InlineOrFileOutput(results(), sessionPrefix);
            try {
                if (sql == null) throw new IllegalArgumentException("Missing statement");
                if (read == null) {
                    try {
                        database(name).query(sql, params, documentColumn, dateColumn, output);
                    } finally {
                        output.close();
                    }
                }
                JSObject result = new JSObject();
                File file = output.spilledFile();
                if (file != null) {
                    result.put("path", file.getAbsolutePath());
                } else {
                    result.put("rows", output.inlineText());
                }
                call.resolve(result);
            } catch (Exception error) {
                File file = output.spilledFile();
                if (file != null) file.delete();
                call.reject(error.getMessage(), error);
            }
        });
    }

    /** Deletes a result file once JavaScript has read it. */
    @PluginMethod
    public void release(PluginCall call) {
        String path = call.getString("path");
        try {
            // Only files directly inside the results directory can be deleted.
            // Canonical paths resolve "..", which a lexical parent check misses.
            File file = path == null ? null : new File(path).getCanonicalFile();
            if (file != null && results().getCanonicalFile().equals(file.getParentFile())) file.delete();
        } catch (IOException error) {
            // An unresolvable path is not a result file.
        }
        call.resolve();
    }

    @PluginMethod
    public void drop(PluginCall call) {
        String name = call.getString("name");
        if (name == null) {
            call.reject("Missing database name");
            return;
        }
        run(call, name, () -> {
            try {
                discardPrefetched(name);
                inspected.remove(name);
                database(name).drop();
                databases.remove(name);
                call.resolve();
            } catch (Exception error) {
                call.reject(error.getMessage(), error);
            }
        });
    }

    @Override
    protected synchronized void handleOnDestroy() {
        destroyed = true;
        for (Prefetched read : prefetched.values()) read.discard();
        prefetched.clear();
        inspected.clear();
        // Close after the statements already queued, without waiting on the main thread.
        for (String name : used) {
            executor(name).execute(() -> {
                LibraryDatabase database = databases.remove(name);
                if (database != null) database.close();
            });
        }
    }
}
