package org.opentubex.app;

import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.app.Activity;
import android.os.SystemClock;
import androidx.test.core.app.ActivityScenario;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry;
import androidx.test.runner.lifecycle.Stage;
import com.getcapacitor.BridgeActivity;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Recreates a scenario's activity and keeps following it. On a slow emulator,
 * ActivityScenario.recreate can lose track of the relaunched instance, whose
 * intent then no longer matches the one the scenario started.
 *
 * Unlike a relaunch for a configuration change, Activity.recreate never calls
 * the old activity's onDetachedFromWindow, where Capacitor destroys its
 * WebView. The old page would keep running beside the new one and hold its
 * Web Locks while it waits for native calls that its destroyed bridge drops,
 * which blocks the new page's settings writes and can keep it from showing
 * its interface. So the old WebView is destroyed here instead.
 */
final class ActivityRecreation<T extends Activity> implements AutoCloseable {
    private final ActivityScenario<T> scenario;
    private final Class<T> type;
    private T current;

    ActivityRecreation(ActivityScenario<T> scenario, Class<T> type) {
        this.scenario = scenario;
        this.type = type;
    }

    void recreate() throws InterruptedException {
        AtomicReference<T> previous = new AtomicReference<>();
        onActivity(activity -> {
            previous.set(activity);
            activity.recreate();
        });
        AtomicReference<T> next = new AtomicReference<>();
        AtomicBoolean detached = new AtomicBoolean(!(previous.get() instanceof BridgeActivity));
        long deadline = SystemClock.uptimeMillis() + 30000;
        while ((next.get() == null || !detached.get()) && SystemClock.uptimeMillis() < deadline) {
            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                if (!detached.get() && previous.get().isDestroyed()) {
                    BridgeActivity destroyed = (BridgeActivity) previous.get();
                    if (destroyed.getBridge() != null) destroyed.getBridge().onDetachedFromWindow();
                    detached.set(true);
                }
                for (Activity activity : ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED)) {
                    if (type.isInstance(activity) && activity != previous.get()) next.set(type.cast(activity));
                }
            });
            if (next.get() == null || !detached.get()) Thread.sleep(100);
        }
        assertNotNull("The recreated activity resumes", next.get());
        assertTrue("The previous activity is destroyed", detached.get());
        current = next.get();
    }

    void onActivity(ActivityScenario.ActivityAction<T> action) {
        T activity = current;
        if (activity == null) scenario.onActivity(action);
        else InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> action.perform(activity));
    }

    /** Finishes a recreated activity the scenario may no longer close. */
    @Override
    public void close() {
        T activity = current;
        if (activity != null) InstrumentationRegistry.getInstrumentation().runOnMainSync(activity::finish);
    }
}
