package org.opentubex.app;

import android.app.Notification;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

final class SubscriptionRefreshNotification {
    static final String CHANNEL_ID = OpenTubeXNotificationChannels.SUBSCRIPTION_REFRESH_ID;
    static final int NOTIFICATION_ID = 0x53554253;

    // Progress rebuilds this notification often; register the channels once per process.
    private static volatile boolean channelsCreated;

    private SubscriptionRefreshNotification() {}

    static Notification build(Context context, String token, String title, String cancelLabel, int progress) {
        if (!channelsCreated) {
            OpenTubeXNotificationChannels.createAll(context);
            channelsCreated = true;
        }
        int accent = ThemeAccent.get(context);
        Notification.Builder builder = new Notification.Builder(context, CHANNEL_ID);

        Intent openApp = new Intent(context, MainActivity.class)
            .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            context,
            0,
            openApp,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        Intent cancelRefresh = new Intent(context, SubscriptionRefreshCancelReceiver.class)
            .setAction(SubscriptionRefreshCancelReceiver.ACTION_CANCEL)
            .putExtra(SubscriptionRefreshCancelReceiver.TOKEN_EXTRA, token);
        PendingIntent cancelIntent = PendingIntent.getBroadcast(
            context,
            token.hashCode(),
            cancelRefresh,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        builder
            .setSmallIcon(R.drawable.ic_stat_opentubex)
            .setColor(accent)
            .setContentTitle(title)
            .setContentText(progress + "%")
            .setCategory(Notification.CATEGORY_PROGRESS)
            .setContentIntent(contentIntent)
            .addAction(new Notification.Action.Builder(0, cancelLabel, cancelIntent).build())
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false);

        if (Build.VERSION.SDK_INT >= 36) {
            // Android draws the bar in the system's color unless its segment has one
            builder.setStyle(new Notification.ProgressStyle().setProgress(progress)
                .addProgressSegment(new Notification.ProgressStyle.Segment(100).setColor(accent)));
        } else {
            builder.setProgress(100, progress, false);
        }

        return builder.build();
    }
}
