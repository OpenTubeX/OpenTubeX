package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.file.Files;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class SubscriptionRefreshResultIndexTest {
    @Rule public TemporaryFolder temporary = new TemporaryFolder();

    @Test
    public void drainingLargeBacklogsReadsBodiesOnlyOnceToIndexAndOnceToConsume() throws Exception {
        File directory = temporary.newFolder();
        for (int i = 0; i < 900; i++) {
            Files.write(new File(directory, "slot-" + i + ".json").toPath(), String.format("%013d", i).getBytes(StandardCharsets.UTF_8));
        }
        AtomicInteger reads = new AtomicInteger();
        SubscriptionRefreshResultIndex.HeaderReader readHeader = file -> {
            reads.incrementAndGet();
            return new SubscriptionRefreshResultIndex.Header(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8), "videos");
        };
        SubscriptionRefreshResultIndex index = new SubscriptionRefreshResultIndex(directory, readHeader);
        for (int i = 0; i < 900; i++) {
            File file = index.first(null, 1).get(0);
            String id = readHeader.read(file).id();
            assertEquals(String.format("%013d", i), id);
            assertEquals(file, index.get(id));
            assertTrue(file.delete());
            index.remove(file);
        }
        assertEquals(List.of(), index.first(null, 1));
        assertEquals(1800, reads.get());
    }

    @Test
    public void oldAcknowledgementsCannotDeleteReplacedSlotsAndRestartKeepsOrder() throws Exception {
        File directory = temporary.newFolder();
        File slot = new File(directory, "slot.json");
        File other = new File(directory, "other.json");
        File shorts = new File(directory, "shorts.json");
        Files.write(slot.toPath(), "001 videos".getBytes(StandardCharsets.UTF_8));
        Files.write(other.toPath(), "002 videos".getBytes(StandardCharsets.UTF_8));
        Files.write(shorts.toPath(), "004 shorts".getBytes(StandardCharsets.UTF_8));
        SubscriptionRefreshResultIndex.HeaderReader readHeader = file -> {
            String[] header = new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8).split(" ");
            return new SubscriptionRefreshResultIndex.Header(header[0], header[1]);
        };
        SubscriptionRefreshResultIndex index = new SubscriptionRefreshResultIndex(directory, readHeader);
        Files.write(slot.toPath(), "003 videos".getBytes(StandardCharsets.UTF_8));
        index.put(slot, "003", "videos");
        assertNull(index.get("001"));
        assertEquals(List.of(other), index.first(null, 1));
        assertEquals(slot, index.get("003"));

        SubscriptionRefreshResultIndex restarted = new SubscriptionRefreshResultIndex(directory, readHeader);
        // A batch holds one feed's results
        assertEquals(List.of(other, slot), restarted.first(null, 10));
        assertNull(restarted.get("001"));
        assertEquals(slot, restarted.get("003"));
        // The feed imported last continues before older results of other feeds
        assertEquals(List.of(shorts), restarted.first("shorts", 10));
        restarted.remove(shorts);
        assertEquals(List.of(other), restarted.first("shorts", 1));
    }
}
