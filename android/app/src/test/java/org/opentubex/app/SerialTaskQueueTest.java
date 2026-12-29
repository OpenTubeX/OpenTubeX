package org.opentubex.app;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

public class SerialTaskQueueTest {
    @Test
    public void runsTasksOneAtATimeInSubmissionOrder() {
        SerialTaskQueue queue = new SerialTaskQueue();
        List<Integer> started = new ArrayList<>();

        queue.enqueue(() -> started.add(1));
        queue.enqueue(() -> started.add(2));
        queue.enqueue(() -> started.add(3));

        assertEquals(List.of(1), started);

        queue.complete();
        assertEquals(List.of(1, 2), started);

        queue.complete();
        assertEquals(List.of(1, 2, 3), started);

        queue.complete();
    }
}
