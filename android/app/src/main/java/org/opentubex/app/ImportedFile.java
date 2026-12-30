package org.opentubex.app;

import static android.provider.DocumentsContract.Document.COLUMN_DISPLAY_NAME;
import static android.provider.DocumentsContract.Document.COLUMN_DOCUMENT_ID;
import static android.provider.DocumentsContract.Document.COLUMN_LAST_MODIFIED;
import static android.provider.DocumentsContract.Document.COLUMN_MIME_TYPE;
import static android.provider.DocumentsContract.Document.COLUMN_SIZE;
import static android.provider.DocumentsContract.Document.MIME_TYPE_DIR;

import android.content.ContentResolver;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Log;
import java.io.FileNotFoundException;
import java.text.Normalizer;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** A file of another app's downloads, in the folder that the user picked. */
final class ImportedFile {
    /** Ends the search of a folder such as a whole memory card */
    private static final int MAX_VISITED_ENTRIES = 200_000;

    final Uri uri;
    final String name;
    final String extension;
    final long size;
    final long modified;

    private ImportedFile(Uri uri, String name, long size, long modified) {
        this.uri = uri;
        this.name = name;
        extension = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        this.size = size;
        this.modified = modified;
    }

    private record Folder(String documentId, String path) {}

    /** The files with these names in a folder and those below it, by their path in it */
    static Map<String, ImportedFile> find(ContentResolver resolver, Uri tree, Set<String> names) throws FileNotFoundException {
        Map<String, ImportedFile> files = new LinkedHashMap<>();
        Deque<Folder> folders = new ArrayDeque<>();
        folders.add(new Folder(DocumentsContract.getTreeDocumentId(tree), ""));
        int visited = 0;
        boolean isRoot = true;
        while (!folders.isEmpty()) {
            Folder folder = folders.remove();
            Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, folder.documentId);
            String[] columns = {COLUMN_DOCUMENT_ID, COLUMN_DISPLAY_NAME, COLUMN_MIME_TYPE, COLUMN_SIZE, COLUMN_LAST_MODIFIED};
            try (Cursor cursor = resolver.query(children, columns, null, null, null)) {
                if (cursor == null) throw new FileNotFoundException("ENOENT");
                while (cursor.moveToNext()) {
                    if (++visited > MAX_VISITED_ENTRIES) return files;
                    String name = cursor.getString(1);
                    if (name == null) continue;
                    if (MIME_TYPE_DIR.equals(cursor.getString(2))) folders.add(new Folder(cursor.getString(0), folder.path + name + "/"));
                    else if (names.contains(Normalizer.normalize(name, Normalizer.Form.NFC))) {
                        files.put(folder.path + name, new ImportedFile(
                            DocumentsContract.buildDocumentUriUsingTree(tree, cursor.getString(0)), name, cursor.getLong(3), cursor.getLong(4)));
                    }
                }
            } catch (FileNotFoundException | RuntimeException error) {
                if (isRoot) throw error;
                Log.w("OpenTubeXYtDlp", "Unable to search a folder for downloads", error);
            }
            isRoot = false;
        }
        return files;
    }
}
