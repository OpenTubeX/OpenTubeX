package org.opentubex.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Queues what a button of an upload notification does, which runs without opening the app. */
public final class UploadNotificationActionReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        // The notification stays when the action could not be saved, so the user can try again.
        if (!ShareActions.add(context, intent.getAction(), intent.getStringExtra(Intent.EXTRA_TEXT), true)) return;
        ShareActionWorker.enqueue(context);
        UploadNotifications.finishAction(context, intent);
    }
}
