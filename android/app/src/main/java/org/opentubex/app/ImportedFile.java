package org.opentubex.app;

import android.content.ContentResolver;
import android.net.Uri;
import java.io.FileNotFoundException;
import java.text.Normalizer;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** A file of another app's downloads, in the folder that the user picked. */
final class ImportedFile {
    final Uri uri;
    final String name;
    final String extension;
    final long size;
    final long modified;

    private ImportedFile(DocumentFolder.Entry file) {
        uri = file.uri();
        name = file.name();
        extension = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        size = file.size();
        modified = file.modified();
    }

    /** The files with these names in a folder and those below it, by their path in it */
    static Map<String, ImportedFile> find(ContentResolver resolver, Uri tree, Set<String> names) throws FileNotFoundException {
        Map<String, ImportedFile> files = new LinkedHashMap<>();
        DocumentFolder.visit(resolver, tree, name -> false, file -> {
            if (names.contains(Normalizer.normalize(file.name(), Normalizer.Form.NFC))) files.put(file.folder() + file.name(), new ImportedFile(file));
            return true;
        });
        return files;
    }
}
