package org.opentubex.app;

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
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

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
    // HTTP fetch, and a release call. Large reads spill to a file in cache.
    private static final int INLINE_RESULT_LIMIT = 64 * 1024;
    private static final String[] PREWARM_DATABASES = {
        "settings", "profiles", "playlists", "history",
        "watch-stats", "recommendations", "search-history",
        "tab-session", "live-reminders", "video-metadata-cache"
    };

    // The app's first read of the whole history is the largest before it shows
    // (see prefetchAll in src/datastores/sqlite.js). Run it while WebView
    // starts, and hand it to that read unless a write committed in between.
    private static final String PREFETCH_DATABASE = "history";
    private static final String PREFETCH_SQL = "SELECT id, data, has_children FROM docs";
    private static final int PREFETCH_DOCUMENT_COLUMN = 1;

    /** A read made before JavaScript asked for it, and the database state it saw. */
    private static final class Prefetched {
        final InlineOrFileOutput output;
        final String stamp;

        Prefetched(InlineOrFileOutput output, String stamp) {
            this.output = output;
            this.stamp = stamp;
        }

        void discard() {
            File file = output.spilledFile();
            if (file != null) file.delete();
        }
    }

    private final Map<String, Prefetched> prefetched = new ConcurrentHashMap<>();

    private File results() {
        return new File(getContext().getCacheDir(), "library-results");
    }

    @Override
    public void load() {
        File resultsDir = results();
        File[] stale = resultsDir.listFiles();
        File dbDir = LibraryDatabase.directory(getContext());
        if (stale != null && stale.length > 0) {
            executor("_cleanup").execute(() -> {
                for (File file : stale) file.delete();
            });
        }
        synchronized (this) {
            if (destroyed) return;
            for (String name : PREWARM_DATABASES) {
                if (!new File(dbDir, "library-" + name + ".sqlite").isFile()) continue;
                used.add(name);
                // The renderer that syncs in the background reads only what it syncs.
                boolean prefetch = name.equals(PREFETCH_DATABASE) && getActivity() instanceof MainActivity;
                executor(name).execute(() -> {
                    try {
                        database(name).warm();
                        if (prefetch) prefetch(name);
                    } catch (RuntimeException ignored) {
                        // Normal JS open will report any database error.
                    }
                });
            }
        }
    }

    private void prefetch(String name) {
        InlineOrFileOutput output = new InlineOrFileOutput(results());
        Prefetched read;
        try {
            try {
                database(name).query(PREFETCH_SQL, null, PREFETCH_DOCUMENT_COLUMN, output);
            } finally {
                output.close();
            }
            read = new Prefetched(output, database(name).changeStamp());
        } catch (Exception error) {
            // The renderer's own read reports any error.
            File file = output.spilledFile();
            if (file != null) file.delete();
            return;
        }
        synchronized (this) {
            if (destroyed) read.discard();
            else prefetched.put(name, read);
        }
    }

    /** The prefetched result of this read, if the database has not changed since. */
    private Prefetched takePrefetched(String name, String sql, JSArray params, int documentColumn) {
        if (!PREFETCH_SQL.equals(sql) || (params != null && params.length() > 0) ||
            documentColumn != PREFETCH_DOCUMENT_COLUMN) return null;
        Prefetched read = prefetched.remove(name);
        if (read == null) return null;
        try {
            if (read.stamp.equals(database(name).changeStamp())) return read;
        } catch (RuntimeException error) {
            // Read again, which reports the error if it persists.
        }
        read.discard();
        return null;
    }

    private LibraryDatabase database(String name) {
        return databases.computeIfAbsent(name, key -> new LibraryDatabase(LibraryDatabase.directory(getContext()), key));
    }

    /** Buffers small JSON results in memory and spills larger ones to a cache file. */
    private static final class InlineOrFileOutput extends OutputStream {
        private final File directory;
        private ByteArrayOutputStream buffer = new ByteArrayOutputStream(1024);
        private File file;
        private OutputStream fileOutput;

        InlineOrFileOutput(File directory) {
            this.directory = directory;
        }

        private void spill() throws IOException {
            if (!directory.isDirectory() && !directory.mkdirs()) {
                throw new IllegalStateException("Unable to create the library results directory");
            }
            file = new File(directory, UUID.randomUUID() + ".json");
            fileOutput = new BufferedOutputStream(new FileOutputStream(file), 64 * 1024);
            buffer.writeTo(fileOutput);
            buffer = null;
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
            return buffer == null ? null : new String(buffer.toByteArray(), StandardCharsets.UTF_8);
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
        run(call, name, () -> {
            Prefetched read = takePrefetched(name, sql, params, documentColumn);
            InlineOrFileOutput output = read != null ? read.output : new InlineOrFileOutput(results());
            try {
                if (sql == null) throw new IllegalArgumentException("Missing statement");
                if (read == null) {
                    try {
                        database(name).query(sql, params, documentColumn, output);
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
                Prefetched read = prefetched.remove(name);
                if (read != null) read.discard();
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
        // Close after the statements already queued, without waiting on the main thread.
        for (String name : used) {
            executor(name).execute(() -> {
                LibraryDatabase database = databases.remove(name);
                if (database != null) database.close();
            });
        }
    }
}
