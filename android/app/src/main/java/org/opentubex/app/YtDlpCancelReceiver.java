package org.opentubex.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** The Cancel button of the download notification, and swiping it away */
public final class YtDlpCancelReceiver extends BroadcastReceiver {
    static final String ACTION_DISMISS = "org.opentubex.app.DISMISS_DOWNLOADS";

    @Override public void onReceive(Context context, Intent intent) {
        PendingResult result = goAsync();
        new Thread(() -> {
            try {
                if (ACTION_DISMISS.equals(intent.getAction())) YtDlpDownloadWorker.dismissNotification(context);
                else YtDlpDownloads.get(context).cancelAll();
            } catch (Exception error) { android.util.Log.w("OpenTubeXYtDlp", "Unable to cancel downloads", error); }
            finally { result.finish(); }
        }, "yt-dlp-cancel").start();
    }
}
