package org.opentubex.app;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;

/** Keeps response bodies on disk; only record IDs, feed types and slot paths stay in memory. */
final class SubscriptionRefreshResultIndex {
    record Header(String id, String feedType) {}

    interface HeaderReader {
        /** @return null to leave the file out */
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
                if (header != null) put(file, header.id(), header.feedType());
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
     * The oldest results of one feed, preferring the given feed's, so that the app imports
     * one feed after another while refreshes of different feeds alternate in the backlog.
     */
    List<File> first(String feedType, int limit) {
        String feed = feedType;
        if (feed == null || entriesById.values().stream().noneMatch(entry -> feedType.equals(entry.feedType()))) {
            if (entriesById.isEmpty()) return List.of();
            feed = entriesById.firstEntry().getValue().feedType();
        }
        List<File> files = new ArrayList<>();
        for (Entry entry : entriesById.values()) {
            if (files.size() >= limit) break;
            if (Objects.equals(feed, entry.feedType())) files.add(entry.file());
        }
        return files;
    }

    File get(String id) {
        Entry entry = entriesById.get(id);
        return entry == null ? null : entry.file();
    }
}
