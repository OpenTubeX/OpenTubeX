package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.SharedPreferences;

import org.junit.Test;

import java.lang.reflect.Proxy;
import java.util.HashMap;
import java.util.Map;

public class SubscriptionRefreshDueTimesTest {
    private static final long MINUTE = 60_000;
    private static final long HALF_HOUR = 30 * MINUTE;
    private static final long DAY = 24 * 60 * MINUTE;

    private final Map<String, Long> saved = new HashMap<>();
    private final SubscriptionRefreshDueTimes dueTimes = new SubscriptionRefreshDueTimes(preferences());

    @Test
    public void typesOfTheSameIntervalStayDueTogether() {
        long start = DAY;
        assertEquals("a new type waits for its interval", start + HALF_HOUR, dueTimes.get("videos", HALF_HOUR, start));
        dueTimes.get("shorts", HALF_HOUR, start);

        // The job runs late, and the second type finishes in a later batch.
        long run = start + HALF_HOUR + 5 * MINUTE;
        assertTrue(dueTimes.isDue("videos", HALF_HOUR, HALF_HOUR, run));
        assertTrue(dueTimes.isDue("shorts", HALF_HOUR, HALF_HOUR, run));
        dueTimes.onRefreshed("videos", HALF_HOUR, run + MINUTE);
        dueTimes.onRefreshed("shorts", HALF_HOUR, run + 9 * MINUTE);

        assertEquals(start + 2 * HALF_HOUR, dueTimes.get("videos", HALF_HOUR, run + 10 * MINUTE));
        assertEquals(start + 2 * HALF_HOUR, dueTimes.get("shorts", HALF_HOUR, run + 10 * MINUTE));
    }

    @Test
    public void aTypeWithALongerIntervalWaitsForItsOwnTurn() {
        dueTimes.get("posts", DAY, 0);
        assertFalse(dueTimes.isDue("posts", DAY, HALF_HOUR, DAY - HALF_HOUR));
        assertTrue("it joins the job right before its turn", dueTimes.isDue("posts", DAY, HALF_HOUR, DAY - 10 * MINUTE));
        dueTimes.onRefreshed("posts", DAY, DAY - 10 * MINUTE);
        assertEquals("which does not make it more frequent", 2 * DAY, dueTimes.get("posts", DAY, DAY));
    }

    @Test
    public void aFailingTypeIsRetriedLessAndLessOften() {
        long now = DAY;
        long previous = 0;
        for (int attempt = 0; attempt < 8; attempt++) {
            dueTimes.onFailed("live", now);
            long delay = dueTimes.get("live", HALF_HOUR, now) - now;
            assertEquals(attempt == 0 ? 15 * MINUTE : Math.min(previous * 2, 300 * MINUTE), delay);
            previous = delay;
            now += delay;
        }
        dueTimes.onRefreshed("live", HALF_HOUR, now);
        dueTimes.onFailed("live", now);
        assertEquals("a success starts over", now + 15 * MINUTE, dueTimes.get("live", HALF_HOUR, now));
    }

    @Test
    public void aRefreshIsNeverPutOffByAChangedIntervalOrClock() {
        dueTimes.get("videos", DAY, 10 * DAY);
        assertEquals("a shorter interval", 10 * DAY + 45 * MINUTE, dueTimes.get("videos", HALF_HOUR, 10 * DAY));
        assertEquals("a clock set back", DAY + 45 * MINUTE, dueTimes.get("videos", HALF_HOUR, DAY));
        dueTimes.onRefreshed("videos", HALF_HOUR, 20 * DAY);
        assertEquals("a device that was off", 20 * DAY + HALF_HOUR, dueTimes.get("videos", HALF_HOUR, 20 * DAY));
    }

    /** Longs in {@link #saved}. */
    private SharedPreferences preferences() {
        ClassLoader loader = getClass().getClassLoader();
        SharedPreferences.Editor editor = (SharedPreferences.Editor) Proxy.newProxyInstance(
            loader, new Class<?>[] { SharedPreferences.Editor.class }, (proxy, method, arguments) -> {
                switch (method.getName()) {
                    case "putLong" -> saved.put((String) arguments[0], (Long) arguments[1]);
                    case "remove" -> saved.remove((String) arguments[0]);
                    case "apply" -> { return null; }
                    default -> throw new UnsupportedOperationException(method.getName());
                }
                return proxy;
            });
        return (SharedPreferences) Proxy.newProxyInstance(
            loader, new Class<?>[] { SharedPreferences.class }, (proxy, method, arguments) -> switch (method.getName()) {
                case "getLong" -> saved.getOrDefault((String) arguments[0], (Long) arguments[1]);
                case "edit" -> editor;
                default -> throw new UnsupportedOperationException(method.getName());
            });
    }
}
