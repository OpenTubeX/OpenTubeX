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
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.function.Predicate;

/** The files in a folder that the user picked, and in those below it. */
final class DocumentFolder {
    /** Ends the search of a folder such as a whole memory card */
    private static final int MAX_VISITED_ENTRIES = 200_000;

    private DocumentFolder() {}

    /** @param folder where in the picked folder the file is, empty or ending with a slash */
    record Entry(Uri uri, String folder, String name, String type, long size, long modified) {}

    interface Visitor {
        /** @return whether to go on */
        boolean visit(Entry file);
    }

    private record Folder(String documentId, String path) {}

    /** @param isSkipped leaves out files by their name, and folders with all that is in them */
    static void visit(ContentResolver resolver, Uri tree, Predicate<String> isSkipped, Visitor visitor) throws FileNotFoundException {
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
                    if (++visited > MAX_VISITED_ENTRIES) return;
                    String name = cursor.getString(1);
                    if (name == null || isSkipped.test(name)) continue;
                    if (MIME_TYPE_DIR.equals(cursor.getString(2))) {
                        folders.add(new Folder(cursor.getString(0), folder.path + name + "/"));
                    } else if (!visitor.visit(new Entry(DocumentsContract.buildDocumentUriUsingTree(tree, cursor.getString(0)),
                        folder.path, name, cursor.getString(2), cursor.getLong(3), cursor.getLong(4)))) return;
                }
            } catch (FileNotFoundException | RuntimeException error) {
                if (isRoot) throw error;
                // Its message can name the folder
                Log.w("OpenTubeX", "Unable to search a folder: " + error.getClass().getSimpleName());
            }
            isRoot = false;
        }
    }
}
