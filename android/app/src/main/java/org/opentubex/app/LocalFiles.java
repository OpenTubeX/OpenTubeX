package org.opentubex.app;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.UriPermission;
import android.content.pm.ProviderInfo;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.util.AtomicFile;
import android.util.Log;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The media files of this device that the user opened, by the random IDs that
 * the renderer names them with. Only those opened outside incognito tabs, with
 * the history on, are saved. See src/main/localFileRegistry.js for the desktop.
 */
public final class LocalFiles {
    private static final String TAG = "OpenTubeXFiles";
    /** Enough for the recent files and some opened folders */
    private static final int MAX_SAVED_FILES = 1000;
    /** Android keeps the access to 512 files and folders, or 128 before Android 11, and drops the oldest. Downloads need some too. */
    private static final int MAX_KEPT_ACCESS = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R ? 400 : 100;
    /** A folder such as a whole memory card opens the first of its files only */
    private static final int MAX_FOLDER_FILES = 1000;
    /** See isHiddenFileName in src/localFiles.js */
    private static final Pattern HIDDEN_PATH = Pattern.compile("(^|/)(\\.|\\$RECYCLE\\.BIN/)", Pattern.CASE_INSENSITIVE);
    private static LocalFiles instance;

    /** @param tree the picked folder that gives access to the file, null for a file of its own */
    private record Entry(Uri uri, Uri tree) {
        /** What Android gives the access to */
        Uri access() { return tree == null ? uri : tree; }
    }

    private final Context context;
    private final AtomicFile file;
    private final Map<String, Entry> entries = new HashMap<>();
    private final Map<Uri, String> ids = new HashMap<>();
    /** The latest last */
    private Set<String> saved = new LinkedHashSet<>();

    public static synchronized LocalFiles get(Context context) {
        if (instance == null) instance = new LocalFiles(context.getApplicationContext());
        return instance;
    }

    private LocalFiles(Context context) {
        this.context = context;
        file = new AtomicFile(new File(context.getNoBackupFilesDir(), "local-files.json"));
        try {
            JSONArray files = new JSONArray(new String(file.readFully(), StandardCharsets.UTF_8));
            for (int i = 0; i < files.length(); i++) {
                JSONObject item = files.getJSONObject(i);
                String id = item.getString("id");
                Entry entry = new Entry(Uri.parse(item.getString("uri")), item.has("tree") ? Uri.parse(item.getString("tree")) : null);
                entries.put(id, entry);
                ids.put(entry.uri, id);
                saved.add(id);
            }
        } catch (java.io.FileNotFoundException error) {
            // Nothing was saved yet
        } catch (IOException | JSONException error) {
            // Error messages can name files, which logs must not
            Log.w(TAG, "Unable to read the saved files: " + error.getClass().getSimpleName());
        }
    }

    /**
     * The file that another app asks this one to open.
     * @return null for anything else, and for files of this app, which other apps can't read themselves
     */
    static Uri getOpenedFile(Context context, Intent intent) {
        Uri uri = intent == null || !Intent.ACTION_VIEW.equals(intent.getAction()) ? null : intent.getData();
        if (uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme()) || uri.getAuthority() == null) return null;
        // The authority can start with the ID of an Android user
        String authority = uri.getAuthority().substring(uri.getAuthority().lastIndexOf('@') + 1);
        ProviderInfo provider = context.getPackageManager().resolveContentProvider(authority, 0);
        return provider != null && context.getPackageName().equals(provider.packageName) ? null : uri;
    }

    /** @return null for a file that can't be read */
    public synchronized JSONObject add(Uri uri) throws JSONException {
        JSONObject details = describe(uri);
        return details == null ? null : details.put("id", register(uri, null));
    }

    /** The media files of a picked folder. @param extensions of media files that Android has no type for */
    synchronized List<JSONObject> addFolder(Uri tree, Set<String> extensions) throws IOException, JSONException {
        List<DocumentFolder.Entry> found = new ArrayList<>();
        DocumentFolder.visit(context.getContentResolver(), tree, file -> {
            if (!HIDDEN_PATH.matcher(file.folder() + file.name()).find() && isMedia(file.name(), file.type(), extensions)) found.add(file);
            return found.size() < MAX_FOLDER_FILES;
        });
        List<JSONObject> files = new ArrayList<>();
        for (DocumentFolder.Entry file : found) {
            files.add(new JSONObject().put("id", register(file.uri(), tree)).put("name", file.name())
                .put("size", file.size()).put("type", file.type()).put("folder", "/" + file.folder()));
        }
        return files;
    }

    static boolean isMedia(String name, String type, Set<String> extensions) {
        return (type != null && (type.startsWith("video/") || type.startsWith("audio/"))) ||
            (name.contains(".") && extensions.contains(name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT)));
    }

    private String register(Uri uri, Uri tree) {
        String id = ids.get(uri);
        if (id == null) {
            id = UUID.randomUUID().toString();
            ids.put(uri, id);
            entries.put(id, new Entry(uri, tree));
        }
        return id;
    }

    /** @return null for a file that isn't known, is gone, or that the app may not read anymore */
    synchronized JSONObject open(String id) throws JSONException {
        Entry entry = entries.get(id);
        JSONObject details = entry == null ? null : describe(entry.uri);
        return details == null ? null : details.put("id", id).put("uri", entry.uri.toString());
    }

    private JSONObject describe(Uri uri) throws JSONException {
        ContentResolver resolver = context.getContentResolver();
        // Opening it is the only sure sign that the file still exists and may be read
        try (ParcelFileDescriptor descriptor = resolver.openFileDescriptor(uri, "r")) {
            if (descriptor == null) return null;
            String name = null;
            long size = -1;
            try (Cursor cursor = resolver.query(uri, new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null)) {
                if (cursor != null && cursor.moveToFirst()) {
                    name = cursor.getString(0);
                    if (!cursor.isNull(1)) size = cursor.getLong(1);
                }
            } catch (RuntimeException error) {
                // Some file managers don't tell
            }
            if (name == null) name = uri.getLastPathSegment();
            return new JSONObject().put("name", name == null ? "" : name)
                .put("size", size >= 0 ? size : Math.max(0, descriptor.getStatSize())).put("type", resolver.getType(uri));
        } catch (IOException | RuntimeException error) {
            Log.w(TAG, "Unable to open a file: " + error.getClass().getSimpleName());
            return null;
        }
    }

    /**
     * Keeps the access to the files after a restart, as far as the app that shared them allows.
     * @param kept other files that must not make room for them, such as queued ones
     */
    void remember(List<String> remembered, List<String> kept) throws IOException, JSONException {
        // Not in one lock, as the downloads ask back
        YtDlpDownloads.get(context).releaseUnused(saveLatest(remembered, kept));
        keepAccess(remembered);
    }

    /** @return the access that only those that made room for the files needed */
    private synchronized Set<Uri> saveLatest(List<String> remembered, List<String> kept) throws IOException, JSONException {
        for (String id : remembered) {
            if (!entries.containsKey(id)) continue;
            saved.remove(id);
            saved.add(id);
        }
        Set<Uri> released = accessOf(saved);
        int room = MAX_KEPT_ACCESS;
        for (Uri access : persistedAccess()) if (!released.contains(access)) room--;
        Set<String> needed = new HashSet<>(remembered);
        needed.addAll(kept);
        for (Iterator<String> ids = saved.iterator(); saved.size() > MAX_SAVED_FILES && ids.hasNext(); ) if (!needed.contains(ids.next())) ids.remove();
        Set<Uri> used = accessOf(saved);
        Set<Uri> neededAccess = accessOf(needed);
        for (Iterator<Uri> access = used.iterator(); used.size() > room && access.hasNext(); ) if (!neededAccess.contains(access.next())) access.remove();
        saved.removeIf(id -> !used.contains(entries.get(id).access()));
        save();
        released.removeAll(used);
        return released;
    }

    /** @return what the files need, by the last file that uses it, the latest last */
    private Set<Uri> accessOf(Set<String> files) {
        Set<Uri> uris = new LinkedHashSet<>();
        for (String id : files) {
            Entry entry = entries.get(id);
            if (entry == null) continue;
            uris.remove(entry.access());
            uris.add(entry.access());
        }
        return uris;
    }

    private synchronized void keepAccess(List<String> remembered) {
        Set<Uri> persisted = persistedAccess();
        for (String id : remembered) {
            // Those of the downloads would make room otherwise
            if (persisted.size() >= MAX_KEPT_ACCESS) return;
            if (!saved.contains(id)) continue;
            Uri access = entries.get(id).access();
            if (persisted.contains(access)) continue;
            try {
                context.getContentResolver().takePersistableUriPermission(access, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                persisted.add(access);
            } catch (SecurityException error) {
                // Most apps give access until this one is closed only
            }
        }
    }

    private Set<Uri> persistedAccess() {
        Set<Uri> uris = new HashSet<>();
        for (UriPermission permission : context.getContentResolver().getPersistedUriPermissions()) uris.add(permission.getUri());
        return uris;
    }

    /** Forgets the other files and gives up the access to them, so `kept` has to name those that are open. */
    void keepOnly(List<String> kept) throws IOException, JSONException {
        YtDlpDownloads.get(context).releaseUnused(forgetOthers(kept));
    }

    private synchronized Set<Uri> forgetOthers(List<String> kept) throws IOException, JSONException {
        Set<Uri> access = accessOf(saved);
        saved.retainAll(kept);
        save();
        return access;
    }

    /** Gives up the access to a file or folder unless a saved file needs it. See YtDlpDownloads.releaseUnused, which asks the downloads too. */
    synchronized void releaseAccess(Uri access) {
        for (String id : saved) if (entries.get(id).access().equals(access)) return;
        try { context.getContentResolver().releasePersistableUriPermission(access, Intent.FLAG_GRANT_READ_URI_PERMISSION); }
        catch (SecurityException ignored) { /* It was revoked already. */ }
    }

    private void save() throws IOException, JSONException {
        JSONArray files = new JSONArray();
        for (String id : saved) {
            Entry entry = entries.get(id);
            files.put(new JSONObject().put("id", id).put("uri", entry.uri.toString()).putOpt("tree", entry.tree == null ? null : entry.tree.toString()));
        }
        FileOutputStream output = file.startWrite();
        try {
            output.write(files.toString().getBytes(StandardCharsets.UTF_8));
            file.finishWrite(output);
        } catch (IOException error) {
            file.failWrite(output);
            throw error;
        }
    }
}
