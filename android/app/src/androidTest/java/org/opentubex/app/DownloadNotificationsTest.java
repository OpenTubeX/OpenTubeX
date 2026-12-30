package org.opentubex.app;

import static org.junit.Assert.*;

import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class DownloadNotificationsTest {
    private Context context;
    private boolean wasVisible;

    @Before public void setUp() throws Exception {
        context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        DeviceTestHelper.grantNotifications();
        manager().cancelAll();
        UploadNotifications.takeShown(context);
        wasVisible = AppVisibility.isVisible();
        AppVisibility.setVisible(false);
    }

    @After public void tearDown() throws Exception {
        AppVisibility.setVisible(wasVisible);
        manager().cancelAll();
        UploadNotifications.takeShown(context);
    }

    @Test public void tellsTheClosedAppsDownloadsAndReplacesAFailureOnceTheRetryCompletes() throws Exception {
        deliver("failed", false, "both");
        Notification failed = awaitNotification("Download failed");
        assertEquals("finished-downloads", failed.getChannelId());
        assertEquals("Test video", failed.extras.getString(Notification.EXTRA_TEXT));
        deliver("completed", false, "both");
        awaitNotification("Download complete");
        assertEquals("The failure is outdated", 1, shown());

        JSONArray queued = UploadNotifications.takeShown(context).getJSONArray("notifications");
        assertEquals("download-failed 7", queued.getJSONObject(0).getString("feedType") + " " + queued.getJSONObject(0).getString("id"));
        assertEquals("download-completed 7/abcdefghijk", queued.getJSONObject(1).getString("feedType") + " " + queued.getJSONObject(1).getString("id"));

        // Playing or removing the download only knows its ID.
        UploadNotifications.cancel(context, "download-completed", "7");
        long deadline = SystemClock.elapsedRealtime() + 5000;
        while (shown() > 0 && SystemClock.elapsedRealtime() < deadline) SystemClock.sleep(50);
        assertEquals(0, shown());
    }

    @Test public void followsTheNotificationModeAndLeavesTheVisibleAppItsOwnToasts() throws Exception {
        deliver("completed", false, "off");
        assertEquals(0, UploadNotifications.takeShown(context).getJSONArray("notifications").length());
        deliver("completed", false, "inApp");
        assertEquals(1, UploadNotifications.takeShown(context).getJSONArray("notifications").length());

        AppVisibility.setVisible(true);
        deliver("completed", false, "system");
        assertEquals(0, UploadNotifications.takeShown(context).getJSONArray("notifications").length());
        deliver("completed", false, "both");
        deliver("completed", true, "both");
        JSONArray queued = UploadNotifications.takeShown(context).getJSONArray("notifications");
        assertFalse("The app shows a toast for downloads the user started", queued.getJSONObject(0).getBoolean("inApp"));
        assertTrue("Automatic downloads have no toast yet", queued.getJSONObject(1).getBoolean("inApp"));
        SystemClock.sleep(500);
        assertEquals(0, shown());

        // System only shows automatic downloads there, which have no toast.
        deliver("completed", true, "system");
        awaitNotification("Automatic download complete");
    }

    private void deliver(String status, boolean automatic, String mode) throws Exception {
        UploadNotifications.deliverDownload(context, new JSONObject().put("id", 7).put("videoId", "abcdefghijk").put("mode", "video")
            .put("title", "Test video").put("status", status).put("automatic", automatic),
            new JSONObject().put("mode", mode)
                .put("completedTitle", "Download complete").put("completedAutomaticTitle", "Automatic download complete")
                .put("failedTitle", "Download failed").put("failedAutomaticTitle", "Automatic download failed"));
    }

    private int shown() {
        int count = 0;
        for (StatusBarNotification notification : manager().getActiveNotifications()) {
            if ("download".equals(notification.getTag())) count++;
        }
        return count;
    }

    private Notification awaitNotification(String title) {
        long deadline = SystemClock.elapsedRealtime() + 5000;
        do {
            for (StatusBarNotification notification : manager().getActiveNotifications()) {
                if (title.equals(notification.getNotification().extras.getString(Notification.EXTRA_TITLE))) return notification.getNotification();
            }
            SystemClock.sleep(50);
        } while (SystemClock.elapsedRealtime() < deadline);
        throw new AssertionError("Not shown: " + title);
    }

    private NotificationManager manager() {
        return context.getSystemService(NotificationManager.class);
    }
}
