package org.opentubex.app;

import java.io.File;
import java.io.IOException;
import java.util.HashMap;
import java.util.Map;
import java.util.TreeMap;

/** Keeps response bodies on disk; only record IDs, feed types and slot paths stay in memory. */
final class SubscriptionRefreshResultIndex {
    record Header(String id, String feedType) {}

    interface HeaderReader {
        Header read(File file) throws IOException;
    }

    private record Entry(File file, String feedType) {}

    private final TreeMap<String, Entry> entriesById = new TreeMap<>();
    private final Map<File, String> idsByFile = new HashMap<>();

    SubscriptionRefreshResultIndex(File directory, HeaderReader readHeader) throws IOException {
        File[] files = directory.listFiles((dir, name) -> name.endsWith(".json"));
        if (files != null) {
            for (File file : files) {
                Header header = readHeader.read(file);
                put(file, header.id(), header.feedType());
            }
        }
    }

    void put(File file, String id, String feedType) {
        remove(file);
        entriesById.put(id, new Entry(file, feedType));
        idsByFile.put(file, id);
    }

    void remove(File file) {
        String id = idsByFile.remove(file);
        if (id != null) entriesById.remove(id);
    }

    /**
     * The oldest result, preferring the given feed's, so that the app imports one
     * feed after another while refreshes of different feeds alternate in the backlog.
     */
    File first(String feedType) {
        if (feedType != null) {
            for (Entry entry : entriesById.values()) {
                if (feedType.equals(entry.feedType())) return entry.file();
            }
        }
        return entriesById.isEmpty() ? null : entriesById.firstEntry().getValue().file();
    }

    File get(String id) {
        Entry entry = entriesById.get(id);
        return entry == null ? null : entry.file();
    }
}
