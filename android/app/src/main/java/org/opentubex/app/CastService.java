package org.opentubex.app;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.net.wifi.WifiManager;
import android.os.IBinder;
import android.os.PowerManager;

/** Keeps the native sender and relay alive after local playback pauses. */
public final class CastService extends Service {
    private static final String ACTION_STOP = "org.opentubex.app.cast.STOP";
    private static Runnable pendingStop;
    private static String pendingId;
    private static final int NOTIFICATION_ID = 0x43415354;
    private static volatile CastService running;
    private String sessionId;
    private Runnable stopSession;
    private PowerManager.WakeLock cpu;
    private WifiManager.WifiLock wifi;

    static boolean isRunning() {
        return running != null;
    }

    /** Call on the main thread whenever a cast service starts or ends. */
    static void onRunningChanged() {
        SubscriptionRefreshWebView.setCastActive(isRunning() || DlnaCastService.isRunning());
    }

    static synchronized void start(Context context, String id, Runnable stop) {
        pendingStop = stop;
        pendingId = id;
        try { context.startForegroundService(new Intent(context, CastService.class)); }
        catch (RuntimeException error) { pendingStop = null; throw error; }
    }

    static synchronized void stop(Context context, String id) {
        if (id == null || !id.equals(pendingId)) return;
        pendingStop = null;
        pendingId = null;
        context.stopService(new Intent(context, CastService.class));
    }

    /**
     * The casting notification, with its texts in the app's current language.
     * Android 12 and earlier show service strings in the device's language.
     */
    static Notification notification(Service service, Class<? extends Service> type, String stopAction) {
        Context strings = AppLocale.localize(service);
        PendingIntent open = PendingIntent.getActivity(service, 0, new Intent(service, MainActivity.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        PendingIntent stop = PendingIntent.getService(service, 0, new Intent(service, type).setAction(stopAction), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new Notification.Builder(service, OpenTubeXNotificationChannels.MEDIA_PLAYBACK_ID)
            .setSmallIcon(R.drawable.ic_stat_opentubex).setContentTitle(strings.getString(R.string.app_name))
            .setContentText(strings.getString(R.string.notification_channel_media_playback_name)).setContentIntent(open)
            .setCategory(Notification.CATEGORY_TRANSPORT).setOngoing(true)
            .addAction(new Notification.Action.Builder(android.R.drawable.ic_media_pause, strings.getString(R.string.media_stop), stop).build()).build();
    }

    /** Redraws the running notification after the app's language changed. */
    static void onLocaleChanged() {
        CastService service = running;
        if (service != null) service.getSystemService(NotificationManager.class).notify(NOTIFICATION_ID, notification(service, CastService.class, ACTION_STOP));
    }

    @Override public void onCreate() {
        super.onCreate();
        running = this;
        onRunningChanged();
        OpenTubeXNotificationChannels.createAll(this);
        cpu = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, getPackageName() + ":google-cast");
        cpu.setReferenceCounted(false);
        wifi = ((WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE)).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, getPackageName() + ":google-cast");
        wifi.setReferenceCounted(false);
        cpu.acquire();
        wifi.acquire();
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        startForeground(NOTIFICATION_ID, notification(this, CastService.class, ACTION_STOP));
        synchronized (CastService.class) {
            sessionId = pendingId;
            stopSession = pendingStop;
            if (pendingStop == null || intent == null || ACTION_STOP.equals(intent.getAction())) stopSelf(startId);
        }
        return START_NOT_STICKY;
    }

    @Override public void onDestroy() {
        running = null;
        onRunningChanged();
        Runnable stop;
        synchronized (CastService.class) {
            stop = stopSession;
            if (sessionId != null && sessionId.equals(pendingId)) { pendingStop = null; pendingId = null; }
        }
        if (stop != null) stop.run();
        if (wifi != null && wifi.isHeld()) wifi.release();
        if (cpu != null && cpu.isHeld()) cpu.release();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
