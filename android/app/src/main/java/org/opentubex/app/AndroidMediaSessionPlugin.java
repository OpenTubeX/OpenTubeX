package org.opentubex.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioManager;
import android.os.Handler;
import android.os.Looper;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.lang.ref.WeakReference;

@CapacitorPlugin(name = "AndroidMediaSession")
public class AndroidMediaSessionPlugin extends Plugin {
    private static WeakReference<AndroidMediaSessionPlugin> activePlugin = new WeakReference<>(null);
    private static volatile boolean ignoreMediaButtons = false;
    private static volatile boolean seekWithMediaButtons = false;
    // Android sends these system broadcasts without a public constant.
    private static final String VOLUME_CHANGED_ACTION = "android.media.VOLUME_CHANGED_ACTION";
    private static final String STREAM_DEVICES_CHANGED_ACTION = "android.media.STREAM_DEVICES_CHANGED_ACTION";
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private AudioManager audioManager;
    private double lastMediaVolume = -1;
    private boolean audioReceiverRegistered = false;
    private final BroadcastReceiver audioReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            // Sent when the headphones or Bluetooth device playing the audio disconnects,
            // just before Android switches the audio to the speaker.
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) {
                notifyListeners("audioOutputLost", new JSObject());
                return;
            }
            double volume = getMediaVolume();
            if (volume == lastMediaVolume) return;
            lastMediaVolume = volume;
            notifyListeners("mediaVolume", new JSObject().put("volume", volume));
        }
    };

    @Override
    public void load() {
        activePlugin = new WeakReference<>(this);
        audioManager = getContext().getSystemService(AudioManager.class);
        lastMediaVolume = getMediaVolume();
        IntentFilter filter = new IntentFilter(VOLUME_CHANGED_ACTION);
        // The media volume belongs to the output device, so switching devices changes it too.
        filter.addAction(STREAM_DEVICES_CHANGED_ACTION);
        filter.addAction(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        ContextCompat.registerReceiver(getContext(), audioReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
        audioReceiverRegistered = true;
    }

    @Override
    protected void handleOnDestroy() {
        // Teardown can run more than once, and unregistering twice throws.
        if (audioReceiverRegistered) {
            audioReceiverRegistered = false;
            getContext().unregisterReceiver(audioReceiver);
        }
        if (activePlugin.get() == this) {
            activePlugin.clear();
            try {
                // Let pending foreground starts run and acknowledge before teardown.
                getContext().startService(new Intent(getContext(), AndroidMediaSessionService.class)
                    .setAction(AndroidMediaSessionService.ACTION_STOP));
            } catch (IllegalStateException | SecurityException error) {
                com.getcapacitor.Logger.error("Could not queue playback service shutdown", error);
            }
        }
        super.handleOnDestroy();
    }

    @PluginMethod
    public void update(PluginCall call) {
        JSObject state = call.getObject("state");
        if (state == null) {
            call.reject("Media state is required");
            return;
        }

        mainHandler.post(() -> {
            if (activePlugin.get() != this) {
                call.resolve();
                return;
            }
            Intent intent = new Intent(getContext(), AndroidMediaSessionService.class)
                .setAction(AndroidMediaSessionService.ACTION_UPDATE)
                .putExtra(AndroidMediaSessionService.EXTRA_STATE, state.toString());
            try {
                ContextCompat.startForegroundService(getContext(), intent);
                call.resolve();
            } catch (IllegalStateException | SecurityException error) {
                call.reject("Android did not allow starting the playback service", error);
            }
        });
    }

    @PluginMethod
    public void clear(PluginCall call) {
        mainHandler.post(() -> {
            try {
                // Deliver the stop after pending updates have acknowledged their
                // foreground starts. stopService() can kill an unstarted service.
                getContext().startService(new Intent(getContext(), AndroidMediaSessionService.class)
                    .setAction(AndroidMediaSessionService.ACTION_UPDATE)
                    .putExtra(AndroidMediaSessionService.EXTRA_STATE, new JSObject()
                        .put("playbackState", "none").toString()));
            } catch (IllegalStateException | SecurityException error) {
                call.reject("Android did not allow clearing the playback service", error);
                return;
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void getMediaVolume(PluginCall call) {
        call.resolve(new JSObject().put("volume", getMediaVolume()));
    }

    /** The media stream's volume from 0 to 1, where 0 also covers a muted stream. */
    private double getMediaVolume() {
        if (audioManager == null || audioManager.isStreamMute(AudioManager.STREAM_MUSIC)) return 0;
        int maximum = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
        return maximum > 0 ? audioManager.getStreamVolume(AudioManager.STREAM_MUSIC) / (double) maximum : 0;
    }

    @PluginMethod
    public void setIgnoreMediaButtons(PluginCall call) {
        ignoreMediaButtons = Boolean.TRUE.equals(call.getBoolean("ignored", false));
        call.resolve();
    }

    static boolean ignoresMediaButtons() {
        return ignoreMediaButtons;
    }

    @PluginMethod
    public void setSeekWithMediaButtons(PluginCall call) {
        seekWithMediaButtons = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        call.resolve();
    }

    static boolean seeksWithMediaButtons() {
        return seekWithMediaButtons;
    }

    static void emitAction(String action) {
        emitAction(action, null, null);
    }

    static void emitAction(String action, Double seekTime, Double seekOffset) {
        AndroidMediaSessionPlugin plugin = activePlugin.get();
        if (plugin == null) {
            return;
        }

        JSObject event = new JSObject();
        event.put("action", action);
        if (seekTime != null) event.put("seekTime", seekTime);
        if (seekOffset != null) event.put("seekOffset", seekOffset);
        plugin.notifyListeners("action", event);
    }
}
