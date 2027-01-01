package org.opentubex.app;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.RemoteAction;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.Icon;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Bundle;
import android.os.IBinder;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;
import android.view.KeyEvent;
import android.view.ViewConfiguration;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

public class AndroidMediaSessionService extends Service {
    static final String ACTION_UPDATE = "org.opentubex.app.media.UPDATE";
    static final String ACTION_STOP = "org.opentubex.app.media.STOP";
    static final String EXTRA_STATE = "state";

    private static final String TAG = "AndroidMediaSession";
    private static final String ACTION_CONTROL_PREFIX = "org.opentubex.app.media.CONTROL.";
    private static final String CHANNEL_ID = OpenTubeXNotificationChannels.MEDIA_PLAYBACK_ID;
    private static final int NOTIFICATION_ID = 0x4d454449;
    private static final long PAUSED_WAKE_LOCK_GRACE_MS = 15_000;

    private PowerManager.WakeLock playbackWakeLock;
    private static volatile AndroidMediaSessionService running;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final AndroidMediaArtwork artworkLoader = new AndroidMediaArtwork(mainHandler::post);
    private final Runnable releasePlaybackWakeLock = () -> {
        if (playbackWakeLock != null && playbackWakeLock.isHeld()) playbackWakeLock.release();
    };
    private boolean headsetPressPending;
    private final Runnable toggleAfterSinglePress = this::toggleAfterSinglePress;
    private MediaSession mediaSession;
    private JSONObject currentState;
    // When the renderer sent currentState, to advance its position on later re-applies.
    private long currentStateAtMs;
    private Bitmap artwork;
    private String artworkUrl = "";
    private String metadataSignature = "";
    private String notificationSignature = "";
    private List<String> pictureInPictureActions = new ArrayList<>();

    @Override
    public void onCreate() {
        super.onCreate();
        running = this;
        OpenTubeXNotificationChannels.createAll(this);
        mediaSession = new MediaSession(this, "OpenTubeX");
        PowerManager powerManager = (PowerManager) getSystemService(Context.POWER_SERVICE);
        playbackWakeLock = powerManager.newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK,
            getPackageName() + ":media-playback"
        );
        playbackWakeLock.setReferenceCounted(false);
        mediaSession.setCallback(new MediaSession.Callback() {
            @Override
            public boolean onMediaButtonEvent(Intent mediaButtonIntent) {
                // Bluetooth devices and wired headsets send media key events.
                // System media controls call the transport methods below, and
                // notification buttons use this service's PendingIntents, so
                // neither passes through here.
                if (AndroidMediaSessionPlugin.ignoresMediaButtons()) return true;
                if (handleMediaButton(mediaButtonIntent.getParcelableExtra(Intent.EXTRA_KEY_EVENT))) return true;
                return super.onMediaButtonEvent(mediaButtonIntent);
            }

            @Override
            public void onPlay() {
                startPlaybackAction(AndroidMediaActions.PLAY);
            }

            @Override
            public void onPause() {
                AndroidMediaSessionPlugin.emitAction(AndroidMediaActions.PAUSE);
            }

            @Override
            public void onStop() {
                AndroidMediaSessionPlugin.emitAction(AndroidMediaActions.STOP);
            }

            @Override
            public void onSkipToPrevious() {
                startPlaybackAction(AndroidMediaActions.PREVIOUS);
            }

            @Override
            public void onSkipToNext() {
                startPlaybackAction(AndroidMediaActions.NEXT);
            }

            @Override
            public void onSeekTo(long positionMs) {
                AndroidMediaSessionPlugin.emitAction(
                    AndroidMediaActions.SEEK_TO,
                    positionMs / 1000.0,
                    null
                );
            }

            // Without an offset, the renderer seeks by the user's interval.
            @Override
            public void onRewind() {
                AndroidMediaSessionPlugin.emitAction(AndroidMediaActions.SEEK_BACKWARD);
            }

            @Override
            public void onFastForward() {
                AndroidMediaSessionPlugin.emitAction(AndroidMediaActions.SEEK_FORWARD);
            }

            @Override
            public void onCustomAction(String action, Bundle extras) {
                // Android 13+ shows custom actions in the system media controls,
                // including on the lock screen.
                if (AndroidMediaActions.isNotificationButton(action)) dispatchNotificationAction(action);
            }
        });
        mediaSession.setActive(true);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();
        if (action != null && action.startsWith(ACTION_CONTROL_PREFIX)) {
            dispatchNotificationAction(action.substring(ACTION_CONTROL_PREFIX.length()));
            return START_NOT_STICKY;
        }

        if (ACTION_STOP.equals(action)) {
            stopPlaybackService(startId);
            return START_NOT_STICKY;
        }

        String serializedState = intent == null ? null : intent.getStringExtra(EXTRA_STATE);
        if (!ACTION_UPDATE.equals(action) || serializedState == null) {
            stopPlaybackService(startId);
            return START_NOT_STICKY;
        }

        try {
            JSONObject nextState = new JSONObject(serializedState);
            currentState = nextState;
            currentStateAtMs = SystemClock.elapsedRealtime();
            mediaSession.setActive(true);
            applyState(currentState, startId);
        } catch (JSONException error) {
            stopPlaybackService(startId);
        }
        return START_NOT_STICKY;
    }

    /**
     * Handles the previous and next keys that Android can't: those that seek by
     * the user's interval instead, and those whose button it does not show as
     * its own, which it ignores.
     * @return whether the key was handled
     */
    private boolean handleMediaButton(KeyEvent event) {
        if (event == null || event.getAction() != KeyEvent.ACTION_DOWN) return false;
        // A press that waits for a second one must not undo a key that follows it, such as pause.
        boolean secondPress = headsetPressPending;
        if (event.getRepeatCount() == 0) {
            mainHandler.removeCallbacks(toggleAfterSinglePress);
            headsetPressPending = false;
        }
        if (currentState == null) return false;
        Set<String> actions = readActions(currentState.optJSONArray("actions"));
        // A video that can't seek, such as a live stream, keeps previous and next.
        boolean seeks = AndroidMediaSessionPlugin.seeksWithMediaButtons() &&
            actions.contains(AndroidMediaActions.SEEK_FORWARD) &&
            actions.contains(AndroidMediaActions.SEEK_BACKWARD);
        List<String> buttons = readButtons(currentState, actions);
        String previous = null;
        String next = null;
        if (seeks) {
            previous = AndroidMediaActions.SEEK_BACKWARD;
            next = AndroidMediaActions.SEEK_FORWARD;
        } else {
            if (actions.contains(AndroidMediaActions.PREVIOUS) && !showsPrevious(buttons)) previous = AndroidMediaActions.PREVIOUS;
            if (actions.contains(AndroidMediaActions.NEXT) && !showsNext(buttons)) next = AndroidMediaActions.NEXT;
        }

        switch (event.getKeyCode()) {
            case KeyEvent.KEYCODE_MEDIA_NEXT -> {
                if (next == null) return false;
                dispatchNotificationAction(next);
            }
            case KeyEvent.KEYCODE_MEDIA_PREVIOUS -> {
                if (previous == null) return false;
                dispatchNotificationAction(previous);
            }
            // Headsets with a single button skip to the next video with a double
            // press. Android detects it, but drops it when there is no next video.
            case KeyEvent.KEYCODE_HEADSETHOOK, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                if (next == null) return false;
                if (event.getRepeatCount() > 0) return true;
                if (secondPress) {
                    dispatchNotificationAction(next);
                } else {
                    headsetPressPending = true;
                    mainHandler.postDelayed(toggleAfterSinglePress, ViewConfiguration.getDoubleTapTimeout());
                }
            }
            default -> {
                return false;
            }
        }
        return true;
    }

    private void toggleAfterSinglePress() {
        headsetPressPending = false;
        if (currentState == null || AndroidMediaSessionPlugin.ignoresMediaButtons()) return;
        if ("playing".equals(currentState.optString("playbackState"))) {
            AndroidMediaSessionPlugin.emitAction(AndroidMediaActions.PAUSE);
        } else {
            startPlaybackAction(AndroidMediaActions.PLAY);
        }
    }

    private void applyState(JSONObject state) {
        applyState(state, 0);
    }

    private void applyState(JSONObject state, int startId) {
        String playbackState = state.optString("playbackState", "none");
        if ("none".equals(playbackState)) {
            stopPlaybackService(startId);
            return;
        }

        Set<String> actions = readActions(state.optJSONArray("actions"));
        List<String> buttons = readButtons(state, actions);
        long durationMs = secondsToMillis(state.optDouble("duration", 0));
        float playbackRate = (float) Math.max(0, state.optDouble("playbackRate", 1));
        long positionMs = secondsToMillis(state.optDouble("position", 0));
        // The renderer only sends positions that drift from the rate, so state
        // re-applied later, such as after the artwork loads, must not go back.
        if ("playing".equals(playbackState)) {
            positionMs += (long) ((SystemClock.elapsedRealtime() - currentStateAtMs) * playbackRate);
        }
        positionMs = Math.min(durationMs, positionMs);
        loadArtwork(state.optString("artwork", ""));

        String nextMetadataSignature = AndroidMediaNotificationState.metadataSignature(
            state.optString("title", ""),
            state.optString("artist", ""),
            durationMs,
            artworkUrl,
            artwork != null
        );
        if (!nextMetadataSignature.equals(metadataSignature)) {
            MediaMetadata.Builder metadata = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, state.optString("title", ""))
                .putString(MediaMetadata.METADATA_KEY_ARTIST, state.optString("artist", ""))
                .putLong(MediaMetadata.METADATA_KEY_DURATION, durationMs);
            if (artwork != null) {
                metadata.putBitmap(MediaMetadata.METADATA_KEY_ART, artwork);
                metadata.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, artwork);
            }
            mediaSession.setMetadata(metadata.build());
            metadataSignature = nextMetadataSignature;
        }

        int nativeState = "playing".equals(playbackState)
            ? PlaybackState.STATE_PLAYING
            : PlaybackState.STATE_PAUSED;
        SubscriptionRefreshWebView.setPlaybackActive(nativeState == PlaybackState.STATE_PLAYING);
        if (nativeState == PlaybackState.STATE_PLAYING) {
            mainHandler.removeCallbacks(releasePlaybackWakeLock);
            if (!playbackWakeLock.isHeld()) playbackWakeLock.acquire();
        } else {
            mainHandler.removeCallbacks(releasePlaybackWakeLock);
            mainHandler.postDelayed(releasePlaybackWakeLock, PAUSED_WAKE_LOCK_GRACE_MS);
        }
        PlaybackState.Builder playback = new PlaybackState.Builder()
            .setActions(toPlaybackActions(actions, buttons))
            .setState(nativeState, positionMs, playbackRate);
        // Android 13+ builds its media controls from the playback state and
        // ignores the notification's buttons. It shows previous on the left and
        // next on the right, and custom actions in the places that are left.
        // Every other button is one, also rewind and fast forward, whose own
        // actions its controls skip.
        for (int index = 0; index < buttons.size(); index++) {
            String action = buttons.get(index);
            if (action.isEmpty() || (index == 0 && showsPrevious(buttons)) || (index == 1 && showsNext(buttons))) continue;
            playback.addCustomAction(new PlaybackState.CustomAction.Builder(
                action,
                text(actionLabel(action)),
                actionIcon(action)
            ).build());
        }
        mediaSession.setPlaybackState(playback.build());
        updatePictureInPictureActions(transportActions(
            actions,
            playbackState,
            state.optBoolean("pictureInPictureSeek")
        ));

        String nextNotificationSignature = AndroidMediaNotificationState.notificationSignature(
            nextMetadataSignature,
            playbackState,
            actions,
            buttons
        );
        // Every startForegroundService request needs an acknowledgement, even
        // when Android demoted an existing service whose notification is unchanged.
        if ((startId != 0 || !nextNotificationSignature.equals(notificationSignature)) &&
            enterForeground(state, actions, buttons)) {
            notificationSignature = nextNotificationSignature;
        }
    }

    private boolean enterForeground(JSONObject state, Set<String> actions, List<String> buttons) {
        try {
            startForeground(NOTIFICATION_ID, buildNotification(state, actions, buttons));
            return true;
        } catch (IllegalStateException error) {
            // Android 12+ refuses this in the background, including after it
            // demoted a paused session. An update admitted just before that
            // demotion must not crash; the next media control promotes again.
            Log.w(TAG, "Android did not allow the playback service in the foreground", error);
            return false;
        }
    }

    private void loadArtwork(String url) {
        if (url.equals(artworkUrl)) return;
        artworkUrl = url;
        artwork = null;
        artworkLoader.load(url, loaded -> {
            artwork = loaded;
            if (currentState != null) applyState(currentState);
        });
    }

    /** Rebuilds the notification and media controls after the app's language changed. */
    static void onLocaleChanged() {
        AndroidMediaSessionService service = running;
        if (service == null || service.currentState == null) return;
        // The renderer skips unchanged states, and these caches skip unchanged controls.
        service.notificationSignature = "";
        service.pictureInPictureActions = new ArrayList<>();
        service.applyState(service.currentState);
    }

    /**
     * A notification text in the app's current language. Android 12 and
     * earlier show service strings in the device's language, and the service
     * can outlive a language change.
     */
    private String text(int id) {
        return AppLocale.localize(this).getString(id);
    }

    private Notification buildNotification(JSONObject state, Set<String> actions, List<String> buttons) {
        Notification.Builder builder = new Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_opentubex)
            .setContentTitle(state.optString("title", text(R.string.app_name)))
            .setContentText(state.optString("artist", ""))
            .setContentIntent(openAppIntent())
            .setDeleteIntent(controlIntent(AndroidMediaActions.STOP, 90))
            .setCategory(Notification.CATEGORY_TRANSPORT)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setOngoing("playing".equals(state.optString("playbackState")));
        if (artwork != null) builder.setLargeIcon(artwork);

        List<String> notificationActions = AndroidMediaNotificationState.notificationActions(
            actions,
            buttons,
            state.optString("playbackState")
        );
        int[] compactIndices = compactActionIndices(notificationActions);
        for (int index = 0; index < notificationActions.size(); index++) {
            builder.addAction(buildNotificationAction(notificationActions.get(index), index));
        }
        builder.setStyle(new Notification.MediaStyle()
            .setMediaSession(mediaSession.getSessionToken())
            .setShowActionsInCompactView(compactIndices));
        return builder.build();
    }

    private Notification.Action buildNotificationAction(String action, int requestCode) {
        return new Notification.Action.Builder(actionIcon(action), text(actionLabel(action)), controlIntent(action, requestCode)).build();
    }

    private static int actionIcon(String action) {
        return switch (action) {
            case AndroidMediaActions.PAUSE -> android.R.drawable.ic_media_pause;
            case AndroidMediaActions.PREVIOUS -> R.drawable.ic_pip_previous;
            case AndroidMediaActions.NEXT -> R.drawable.ic_pip_next;
            case AndroidMediaActions.STOP -> android.R.drawable.ic_menu_close_clear_cancel;
            case AndroidMediaActions.PLAY -> android.R.drawable.ic_media_play;
            // They seek by the user's interval, which an icon showing 10 seconds would misstate.
            case AndroidMediaActions.SEEK_BACKWARD -> R.drawable.ic_media_rewind;
            case AndroidMediaActions.SEEK_FORWARD -> R.drawable.ic_media_fast_forward;
            case AndroidMediaActions.PREVIOUS_CHAPTER -> R.drawable.ic_media_previous_chapter;
            case AndroidMediaActions.NEXT_CHAPTER -> R.drawable.ic_media_next_chapter;
            case AndroidMediaActions.ENABLE_LOOP -> R.drawable.ic_media_loop;
            // Shows that the video loops, like a switch that is on.
            case AndroidMediaActions.DISABLE_LOOP -> R.drawable.ic_media_loop_on;
            default -> R.drawable.ic_media_mark;
        };
    }

    private static int actionLabel(String action) {
        return switch (action) {
            case AndroidMediaActions.PAUSE -> R.string.media_pause;
            case AndroidMediaActions.PREVIOUS -> R.string.media_previous;
            case AndroidMediaActions.NEXT -> R.string.media_next;
            case AndroidMediaActions.STOP -> R.string.media_stop;
            case AndroidMediaActions.PLAY -> R.string.media_play;
            case AndroidMediaActions.SEEK_BACKWARD -> R.string.media_rewind;
            case AndroidMediaActions.SEEK_FORWARD -> R.string.media_fast_forward;
            case AndroidMediaActions.PREVIOUS_CHAPTER -> R.string.media_previous_chapter;
            case AndroidMediaActions.NEXT_CHAPTER -> R.string.media_next_chapter;
            case AndroidMediaActions.ENABLE_LOOP -> R.string.media_enable_loop;
            case AndroidMediaActions.DISABLE_LOOP -> R.string.media_disable_loop;
            default -> R.string.media_mark;
        };
    }

    private PendingIntent openAppIntent() {
        // Launcher aliases can change while this notification is still present.
        Intent launch = new Intent(this, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(
            this,
            100,
            launch,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private PendingIntent controlIntent(String action, int requestCode) {
        Intent intent = new Intent(this, AndroidMediaSessionService.class)
            .setAction(ACTION_CONTROL_PREFIX + action);
        return PendingIntent.getService(
            this,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private void dispatchNotificationAction(String action) {
        if (AndroidMediaActions.startsPlayback(action)) {
            startPlaybackAction(action);
        } else {
            AndroidMediaSessionPlugin.emitAction(action);
        }
    }

    private void startPlaybackAction(String action) {
        promoteForPlayback();
        AndroidMediaSessionPlugin.emitAction(action);
    }

    /**
     * Android 16+ demotes a media service that stays paused, which lets the app
     * be cached and frozen while its notification remains. A media control only
     * grants a brief exemption to start a foreground service and thaws the app
     * briefly. Promote the service right away, because the renderer may not
     * reach its own playing update before that window ends.
     */
    private void promoteForPlayback() {
        if (currentState == null) return;
        Set<String> actions = readActions(currentState.optJSONArray("actions"));
        List<String> buttons = readButtons(currentState, actions);
        if (!enterForeground(currentState, actions, buttons)) return;
        // Keep the CPU awake until the renderer reports playback.
        mainHandler.removeCallbacks(releasePlaybackWakeLock);
        if (!playbackWakeLock.isHeld()) playbackWakeLock.acquire();
        if (!"playing".equals(currentState.optString("playbackState"))) {
            mainHandler.postDelayed(releasePlaybackWakeLock, PAUSED_WAKE_LOCK_GRACE_MS);
        }
    }

    private void updatePictureInPictureActions(List<String> actions) {
        if (actions.equals(pictureInPictureActions)) return;
        pictureInPictureActions = actions;
        List<RemoteAction> remoteActions = new ArrayList<>();
        for (int index = 0; index < actions.size(); index++) {
            remoteActions.add(buildPictureInPictureAction(actions.get(index), index));
        }
        PictureInPictureActions.set(remoteActions);
    }

    /**
     * System UI loads resource icons as the device's main user. Android 17 (unlike
     * 15) no longer lets it find an app that only another profile, such as a work
     * profile, has installed, so its buttons work but stay invisible. Send the
     * picture itself instead, compressed because the page sends the icons along
     * with the video's position for every frame it scrolls.
     */
    static Icon pictureInPictureIcon(Context context, int id) {
        Drawable drawable = context.getDrawable(id);
        Bitmap bitmap = Bitmap.createBitmap(
            drawable.getIntrinsicWidth(), drawable.getIntrinsicHeight(), Bitmap.Config.ARGB_8888);
        drawable.setBounds(0, 0, bitmap.getWidth(), bitmap.getHeight());
        drawable.draw(new Canvas(bitmap));
        ByteArrayOutputStream png = new ByteArrayOutputStream();
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, png);
        return Icon.createWithData(png.toByteArray(), 0, png.size());
    }

    private RemoteAction buildPictureInPictureAction(String action, int requestCode) {
        int icon = switch (action) {
            case AndroidMediaActions.PAUSE -> R.drawable.ic_pip_pause;
            case AndroidMediaActions.PLAY -> R.drawable.ic_pip_play;
            default -> actionIcon(action);
        };
        String title = text(actionLabel(action));
        return new RemoteAction(pictureInPictureIcon(this, icon), title, title, controlIntent(action, requestCode));
    }

    /**
     * Android may show only three Picture-in-Picture buttons, so previous and next
     * share their places with rewind and fast forward. The video may lack the
     * preferred ones, such as a live stream that can't rewind.
     */
    private static List<String> transportActions(Set<String> actions, String playbackState, boolean preferSeek) {
        List<String> result = new ArrayList<>();
        addFirstAvailable(result, actions, preferSeek, AndroidMediaActions.SEEK_BACKWARD, AndroidMediaActions.PREVIOUS);

        String toggle = "playing".equals(playbackState) ? AndroidMediaActions.PAUSE : AndroidMediaActions.PLAY;
        if (actions.contains(toggle)) result.add(toggle);

        addFirstAvailable(result, actions, preferSeek, AndroidMediaActions.SEEK_FORWARD, AndroidMediaActions.NEXT);
        return result;
    }

    private static void addFirstAvailable(
        List<String> result,
        Set<String> actions,
        boolean preferSeek,
        String seek,
        String skip
    ) {
        String preferred = preferSeek ? seek : skip;
        String fallback = preferSeek ? skip : seek;
        if (actions.contains(preferred)) result.add(preferred);
        else if (actions.contains(fallback)) result.add(fallback);
    }

    private int[] compactActionIndices(List<String> actions) {
        int count = Math.min(3, actions.size());
        int[] indices = new int[count];
        for (int index = 0; index < count; index++) indices[index] = index;
        return indices;
    }

    private Set<String> readActions(JSONArray values) {
        Set<String> actions = new HashSet<>();
        if (values == null) return actions;
        for (int index = 0; index < values.length(); index++) {
            actions.add(values.optString(index));
        }
        return actions;
    }

    /**
     * The user's buttons for the actions the video offers: those left and right
     * of play or pause, which are empty without one, and the ones after them.
     */
    private static List<String> readButtons(JSONObject state, Set<String> actions) {
        List<String> result = new ArrayList<>();
        JSONArray values = state.optJSONArray("notificationActions");
        for (int index = 0; values != null && index < values.length(); index++) {
            String action = values.optString(index);
            if (AndroidMediaActions.isNotificationButton(action) && actions.contains(action)) result.add(action);
            else if (index < 2) result.add("");
        }
        while (result.size() < 2) result.add("");
        return result;
    }

    /** Whether Android shows its own previous button, instead of one like the others or none. */
    private static boolean showsPrevious(List<String> buttons) {
        return AndroidMediaActions.PREVIOUS.equals(buttons.get(0));
    }

    private static boolean showsNext(List<String> buttons) {
        return AndroidMediaActions.NEXT.equals(buttons.get(1));
    }

    private long toPlaybackActions(Set<String> actions, List<String> buttons) {
        long result = 0;
        if (actions.contains(AndroidMediaActions.PLAY)) result |= PlaybackState.ACTION_PLAY;
        if (actions.contains(AndroidMediaActions.PAUSE)) result |= PlaybackState.ACTION_PAUSE;
        if (actions.contains(AndroidMediaActions.STOP)) result |= PlaybackState.ACTION_STOP;
        if (actions.contains(AndroidMediaActions.SEEK_BACKWARD)) result |= PlaybackState.ACTION_REWIND;
        if (actions.contains(AndroidMediaActions.SEEK_FORWARD)) result |= PlaybackState.ACTION_FAST_FORWARD;
        if (actions.contains(AndroidMediaActions.SEEK_TO)) result |= PlaybackState.ACTION_SEEK_TO;
        if (showsPrevious(buttons)) result |= PlaybackState.ACTION_SKIP_TO_PREVIOUS;
        if (showsNext(buttons)) result |= PlaybackState.ACTION_SKIP_TO_NEXT;
        return result;
    }

    private long secondsToMillis(double seconds) {
        if (!Double.isFinite(seconds) || seconds <= 0) return 0;
        return (long) Math.min(Long.MAX_VALUE, seconds * 1000);
    }

    private void stopPlaybackService(int startId) {
        currentState = null;
        SubscriptionRefreshWebView.setPlaybackActive(false);
        artworkUrl = "";
        artwork = null;
        artworkLoader.cancel();
        metadataSignature = "";
        notificationSignature = "";
        updatePictureInPictureActions(new ArrayList<>());
        mainHandler.removeCallbacks(releasePlaybackWakeLock);
        releasePlaybackWakeLock.run();
        mediaSession.setActive(false);
        stopForeground(STOP_FOREGROUND_REMOVE);
        // A later foreground start may already be queued when a clear arrives.
        // Leave that start alive so onStartCommand can acknowledge it.
        if (startId == 0) stopSelf(); else stopSelf(startId);
    }

    @Override
    public void onDestroy() {
        running = null;
        currentState = null;
        SubscriptionRefreshWebView.setPlaybackActive(false);
        artworkUrl = "";
        artworkLoader.cancel();
        updatePictureInPictureActions(new ArrayList<>());
        mainHandler.removeCallbacks(releasePlaybackWakeLock);
        releasePlaybackWakeLock.run();
        mediaSession.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
