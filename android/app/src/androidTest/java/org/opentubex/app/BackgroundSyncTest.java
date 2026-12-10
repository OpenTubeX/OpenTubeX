package org.opentubex.app;

import static org.junit.Assert.*;

import android.content.Context;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class BackgroundSyncTest {
    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();

    @Test
    public void aClosedAppSyncsInAHiddenRendererThatGivesWayToTheApp() throws Exception {
        assertFalse("no renderer runs in the test process", BackgroundSyncPlugin.hasRenderer());
        // Capacitor's bridge expects an activity. A worker has none, so a stand-in
        // must load the page and let it report back without crashing the process.
        assertTrue("the hidden renderer reports the end of its sync",
            BackgroundSyncRenderer.sync(context, TimeUnit.MINUTES.toMillis(2), () -> false));
        assertFalse("the hidden renderer is not the app's", BackgroundSyncPlugin.hasRenderer());

        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            assertTrue(BackgroundSyncPlugin.hasRenderer());
            assertFalse("the app's renderer syncs by itself",
                BackgroundSyncRenderer.sync(context, TimeUnit.MINUTES.toMillis(2), () -> false));
        }
    }

    @Test
    public void notificationsWaitForARunningHiddenRendererAndThenSyncAgain() throws Exception {
        ExecutorService periodicJob = Executors.newSingleThreadExecutor();
        try {
            Future<Boolean> periodic = periodicJob.submit(() ->
                BackgroundSyncRenderer.sync(context, TimeUnit.MINUTES.toMillis(2), () -> false));
            AtomicBoolean loaded = new AtomicBoolean();
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30);
            while (!loaded.get() && !periodic.isDone() && System.nanoTime() < deadline) {
                InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> loaded.set(BackgroundSyncRenderer.isLoaded()));
            }
            assertTrue("the periodic job's hidden renderer loads", loaded.get());
            // A second renderer would write the same databases, so this waits for
            // the running one, then syncs again, as that one's sync may have
            // ended long before its other tasks. Without a sync server, its own
            // renderer reports that it did not sync.
            assertFalse("the sync before notifications reports the end of its own sync",
                BackgroundSyncRenderer.run(context, BackgroundSyncRenderer.REASON_NOTIFICATIONS, TimeUnit.MINUTES.toMillis(2), () -> false));
            assertTrue("the periodic renderer ended before it", periodic.isDone() && periodic.get());
        } finally {
            periodicJob.shutdownNow();
        }
    }
}
