package org.opentubex.app;

import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.net.wifi.WifiManager;
import android.os.IBinder;
import android.os.PowerManager;

/** Owns the native relay's background lifetime independently of local playback. */
public final class DlnaCastService extends Service {
    private static final String ACTION_STOP = "org.opentubex.app.dlna.STOP";
    private static final int NOTIFICATION_ID = 0x444c4e41;
    private static volatile DlnaCastService running;
    private static DlnaMediaServer pendingRelay;
    private DlnaMediaServer relay;
    private PowerManager.WakeLock cpu;
    private WifiManager.WifiLock wifi;

    static boolean isRunning() {
        return running != null;
    }

    static synchronized void start(Context context, DlnaMediaServer server) {
        pendingRelay = server;
        try { context.startForegroundService(new Intent(context, DlnaCastService.class)); }
        catch (RuntimeException error) { pendingRelay = null; throw error; }
    }

    static synchronized void stop(Context context, DlnaMediaServer server) {
        if (pendingRelay == server) {
            pendingRelay = null;
            context.stopService(new Intent(context, DlnaCastService.class));
        }
    }

    /** Redraws the running notification after the app's language changed. */
    static void onLocaleChanged() {
        DlnaCastService service = running;
        if (service != null) service.getSystemService(NotificationManager.class).notify(NOTIFICATION_ID, CastService.notification(service, DlnaCastService.class, ACTION_STOP));
    }

    @Override public void onCreate() {
        super.onCreate();
        running = this;
        CastService.onRunningChanged();
        OpenTubeXNotificationChannels.createAll(this);
        cpu = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, getPackageName() + ":dlna-cast");
        cpu.setReferenceCounted(false);
        wifi = ((WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE)).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, getPackageName() + ":dlna-cast");
        wifi.setReferenceCounted(false);
        cpu.acquire();
        wifi.acquire();
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        // Acknowledge every foreground start, including one stopped during startup.
        startForeground(NOTIFICATION_ID, CastService.notification(this, DlnaCastService.class, ACTION_STOP));
        synchronized (DlnaCastService.class) { relay = pendingRelay; }
        if (relay != null && intent != null && ACTION_STOP.equals(intent.getAction())) {
            relay.stoppedByUser = true;
            relay.muxFailed = false;
        }
        if (relay == null || intent == null || ACTION_STOP.equals(intent.getAction())) stopSelf(startId);
        return START_NOT_STICKY;
    }

    @Override public void onDestroy() {
        running = null;
        CastService.onRunningChanged();
        synchronized (DlnaCastService.class) {
            if (pendingRelay == relay) pendingRelay = null;
        }
        if (relay != null) { if (!relay.stoppedByUser) relay.muxFailed = true; relay.close(); relay = null; }
        if (wifi != null && wifi.isHeld()) wifi.release();
        if (cpu != null && cpu.isHeld()) cpu.release();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
