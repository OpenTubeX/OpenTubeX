package org.opentubex.app;

import static org.junit.Assert.*;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.RemoteAction;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.os.SystemClock;

import androidx.core.content.ContextCompat;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.lang.ref.WeakReference;
import java.util.Arrays;

@RunWith(AndroidJUnit4.class)
public class AndroidMediaSessionLifecycleTest {
    @Test public void mediaNotificationIconHasTransparentLogoBackground() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> {
                activity.getBridge().getWebView().loadUrl("about:blank");
                ContextCompat.startForegroundService(context, new Intent(context, AndroidMediaSessionService.class)
                    .setAction(AndroidMediaSessionService.ACTION_UPDATE)
                    .putExtra(AndroidMediaSessionService.EXTRA_STATE,
                        "{\"title\":\"Notification icon regression\",\"playbackState\":\"paused\"}"));
            });
            awaitForeground(context);
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            Notification notification = Arrays.stream(manager.getActiveNotifications())
                .filter(n -> n.getId() == 0x4d454449).findFirst().orElseThrow().getNotification();
            Drawable icon = notification.getSmallIcon().loadDrawable(context);
            assertNotNull("Media notification has a drawable icon", icon);
            Bitmap rendered = Bitmap.createBitmap(96, 96, Bitmap.Config.ARGB_8888);
            icon.setBounds(0, 0, rendered.getWidth(), rendered.getHeight());
            icon.draw(new Canvas(rendered));
            int opaquePixels = 0;
            for (int y = 0; y < rendered.getHeight(); y++) {
                for (int x = 0; x < rendered.getWidth(); x++) {
                    if (Color.alpha(rendered.getPixel(x, y)) > 0) opaquePixels++;
                }
            }
            assertEquals("Notification tint must not turn the background into a rectangle",
                0, Color.alpha(rendered.getPixel(0, 0)));
            assertTrue("The logo must remain visible", opaquePixels > 96 * 96 / 10);
            assertTrue("The logo needs transparent space, not a filled rectangle", opaquePixels < 96 * 96 / 2);
        } finally {
            context.stopService(new Intent(context, AndroidMediaSessionService.class));
        }
    }

    @Test public void pictureInPictureControlsFollowPlaybackState() {
        // System UI finds no media session for apps in a work profile, so the
        // Picture-in-Picture menu shows only these app actions there.
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String actions = ",\"actions\":[\"play\",\"pause\",\"seekbackward\",\"seekforward\"]}";
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> activity.getBridge().getWebView().loadUrl("about:blank"));
            sendState(context, "{\"title\":\"PiP controls\",\"playbackState\":\"playing\"" + actions);
            awaitPictureInPictureActions(context, R.string.media_rewind, R.string.media_pause, R.string.media_fast_forward);
            // Android 17's System UI cannot load resource icons of an app that
            // only a work profile has installed, which leaves them invisible.
            for (RemoteAction action : PictureInPictureActions.get()) {
                assertNotNull("Picture-in-Picture icon", action.getIcon().loadDrawable(context));
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    assertNotEquals("Picture-in-Picture icon type", Icon.TYPE_RESOURCE, action.getIcon().getType());
                }
            }
            sendState(context, "{\"title\":\"PiP controls\",\"playbackState\":\"paused\"" + actions);
            awaitPictureInPictureActions(context, R.string.media_rewind, R.string.media_play, R.string.media_fast_forward);

            String skip = "\"play\",\"pause\",\"previoustrack\",\"nexttrack\"";
            String playlist = "{\"title\":\"PiP controls\",\"playbackState\":\"playing\",\"actions\":[" + skip;
            sendState(context, playlist + ",\"seekbackward\",\"seekforward\"]}");
            awaitPictureInPictureActions(context, R.string.media_previous, R.string.media_pause, R.string.media_next);
            sendState(context, playlist + ",\"seekbackward\",\"seekforward\"],\"pictureInPictureSeek\":true}");
            awaitPictureInPictureActions(context, R.string.media_rewind, R.string.media_pause, R.string.media_fast_forward);
            // A live stream that can't rewind still offers previous and next.
            sendState(context, playlist + "],\"pictureInPictureSeek\":true}");
            awaitPictureInPictureActions(context, R.string.media_previous, R.string.media_pause, R.string.media_next);

            context.startService(new Intent(context, AndroidMediaSessionService.class)
                .setAction(AndroidMediaSessionService.ACTION_UPDATE)
                .putExtra(AndroidMediaSessionService.EXTRA_STATE, "{\"playbackState\":\"none\"}"));
            awaitPictureInPictureActions(context);
        } finally {
            context.stopService(new Intent(context, AndroidMediaSessionService.class));
        }
    }

    @Test public void finalPositionUpdateAfterClearDoesNotCrashTheProcess() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> {
                activity.getBridge().getWebView().loadUrl("about:blank");
                // ended clears the notification; the final timeupdate can still
                // request foreground startup before Android delivers that clear.
                context.startService(new Intent(context, AndroidMediaSessionService.class)
                    .setAction(AndroidMediaSessionService.ACTION_UPDATE)
                    .putExtra(AndroidMediaSessionService.EXTRA_STATE, "{\"playbackState\":\"none\"}"));
                ContextCompat.startForegroundService(context, new Intent(context, AndroidMediaSessionService.class)
                    .setAction(AndroidMediaSessionService.ACTION_UPDATE)
                    .putExtra(AndroidMediaSessionService.EXTRA_STATE,
                        "{\"title\":\"Final position regression\",\"playbackState\":\"paused\"}"));
            });
            awaitForeground(context);
            SystemClock.sleep(10000);
            assertTrue("A newer playback request must survive the earlier clear", hasForegroundNotification(context));
        }
    }

    @Test public void activityTeardownAfterUpdateDoesNotCrashTheProcess() throws Exception {
        assertActivityTeardown(false);
    }

    @Test public void queuedUpdateCannotRestartPlaybackAfterActivityTeardown() throws Exception {
        assertActivityTeardown(true);
    }

    private void assertActivityTeardown(boolean beforeStartup) throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        java.util.concurrent.CountDownLatch destroyed = new java.util.concurrent.CountDownLatch(1);
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> {
                activity.getBridge().getWebView().loadUrl("about:blank");
                AndroidMediaSessionPlugin plugin = (AndroidMediaSessionPlugin)
                    activity.getBridge().getPlugin("AndroidMediaSession").getInstance();
                com.getcapacitor.JSObject data = new com.getcapacitor.JSObject();
                data.put("state", new com.getcapacitor.JSObject()
                    .put("title", "Activity teardown regression")
                    .put("playbackState", "paused"));
                Runnable destroy = () -> {
                    // Replay activity cleanup before Android delivers onStartCommand.
                    // Finishing alone leaves that ordering up to the system scheduler.
                    plugin.handleOnDestroy();
                    activity.finish();
                    destroyed.countDown();
                };
                plugin.update(new com.getcapacitor.PluginCall(null, "AndroidMediaSession", "test", "update", data) {
                    @Override public void resolve() {
                        if (!beforeStartup) destroy.run();
                    }
                });
                if (beforeStartup) destroy.run();
            });
            assertTrue(destroyed.await(3, java.util.concurrent.TimeUnit.SECONDS));
            scenario.moveToState(androidx.lifecycle.Lifecycle.State.DESTROYED);
            SystemClock.sleep(1500);
            assertFalse("activity teardown removes media controls", hasForegroundNotification(context));
        }
    }

    private static void sendState(Context context, String state) {
        ContextCompat.startForegroundService(context, new Intent(context, AndroidMediaSessionService.class)
            .setAction(AndroidMediaSessionService.ACTION_UPDATE)
            .putExtra(AndroidMediaSessionService.EXTRA_STATE, state));
    }

    private static void awaitPictureInPictureActions(Context context, int... labels) {
        java.util.List<String> expected = Arrays.stream(labels).mapToObj(context::getString)
            .collect(java.util.stream.Collectors.toList());
        java.util.List<String> actual = java.util.Collections.emptyList();
        long deadline = SystemClock.uptimeMillis() + 3000;
        while (SystemClock.uptimeMillis() < deadline) {
            java.util.List<String> titles = new java.util.ArrayList<>();
            InstrumentationRegistry.getInstrumentation().runOnMainSync(() ->
                PictureInPictureActions.get().forEach(action -> titles.add(action.getTitle().toString())));
            actual = titles;
            if (actual.equals(expected)) return;
            SystemClock.sleep(20);
        }
        assertEquals("Picture-in-Picture controls", expected, actual);
    }

    private static boolean hasForegroundNotification(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        return Arrays.stream(manager.getActiveNotifications()).anyMatch(n ->
            n.getId() == 0x4d454449 && (n.getNotification().flags & Notification.FLAG_FOREGROUND_SERVICE) != 0);
    }

    private static void awaitForeground(Context context) {
        long deadline = SystemClock.uptimeMillis() + 3000;
        while (!hasForegroundNotification(context) && SystemClock.uptimeMillis() < deadline) SystemClock.sleep(20);
        assertTrue("Every foreground service start must acknowledge even unchanged notification content", hasForegroundNotification(context));
    }
}
