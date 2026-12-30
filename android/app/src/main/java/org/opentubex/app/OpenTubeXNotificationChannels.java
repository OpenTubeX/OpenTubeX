package org.opentubex.app;

import android.app.NotificationChannel;
import android.app.NotificationChannelGroup;
import android.app.NotificationManager;
import android.content.Context;

import java.util.List;

final class OpenTubeXNotificationChannels {
    static final String GROUP_ID = "opentubex";
    // Android keeps the user's settings of a channel under its ID, so these must not change.
    static final String MEDIA_PLAYBACK_ID = "media-playback";
    static final String SUBSCRIPTION_REFRESH_ID = "subscription-refresh";
    static final String DOWNLOADS_ID = "yt-dlp-downloads";
    static final String FINISHED_DOWNLOADS_ID = "finished-downloads";
    static final String LIVE_REMINDERS_ID = "live-reminders";
    static final String NEW_UPLOADS_ID = "new-uploads";
    static final String COMMENT_REPLIES_ID = "comment-replies";
    private static final String OBSOLETE_LOCAL_NOTIFICATIONS_DEFAULT_ID = "default";

    private OpenTubeXNotificationChannels() {}

    /** Synchronized so a caller that read an older language cannot publish its names last. */
    static synchronized void createAll(Context base) {
        Context context = AppLocale.localize(base);

        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannelGroup(new NotificationChannelGroup(GROUP_ID, context.getString(R.string.app_name)));
        manager.createNotificationChannels(List.of(
            // AndroidMediaSessionService owns the media playback notification.
            channel(context, MEDIA_PLAYBACK_ID, R.string.notification_channel_media_playback_name,
                R.string.notification_channel_media_playback_description, NotificationManager.IMPORTANCE_LOW, false),
            // SubscriptionRefreshWorker owns foreground and scheduled progress.
            channel(context, SUBSCRIPTION_REFRESH_ID, R.string.notification_channel_subscription_refresh_name,
                R.string.notification_channel_subscription_refresh_description, NotificationManager.IMPORTANCE_LOW, false),
            // Capacitor LocalNotifications owns scheduled live reminders.
            channel(context, LIVE_REMINDERS_ID, R.string.notification_channel_live_reminders_name,
                R.string.notification_channel_live_reminders_description, NotificationManager.IMPORTANCE_HIGH, true),
            channel(context, DOWNLOADS_ID, R.string.notification_channel_downloads_name,
                R.string.notification_channel_downloads_description, NotificationManager.IMPORTANCE_LOW, false),
            // UploadNotifications owns alerts for finished downloads and new subscription content.
            channel(context, FINISHED_DOWNLOADS_ID, R.string.notification_channel_finished_downloads_name,
                R.string.notification_channel_finished_downloads_description, NotificationManager.IMPORTANCE_DEFAULT, true),
            channel(context, NEW_UPLOADS_ID, R.string.notification_channel_new_uploads_name,
                R.string.notification_channel_new_uploads_description, NotificationManager.IMPORTANCE_DEFAULT, true),
            // Replies to watched comments and hearts on the account's
            channel(context, COMMENT_REPLIES_ID, R.string.notification_channel_comment_replies_name,
                R.string.notification_channel_comment_replies_description, NotificationManager.IMPORTANCE_DEFAULT, true)
        ));
        // Capacitor creates a generic fallback channel when its plugin loads.
        // Every notification in this app has a purpose-specific channel, and
        // live-reminders is the defined replacement for the old fallback.
        manager.deleteNotificationChannel(OBSOLETE_LOCAL_NOTIFICATIONS_DEFAULT_ID);
    }

    private static NotificationChannel channel(Context context, String id, int name, int description, int importance, boolean showBadge) {
        NotificationChannel channel = new NotificationChannel(id, context.getString(name), importance);
        // API 26 keeps existing channels in their original group. Keep
        // their IDs and user preferences; newer Android versions regroup them.
        channel.setGroup(GROUP_ID);
        channel.setDescription(context.getString(description));
        channel.setShowBadge(showBadge);
        return channel;
    }
}
