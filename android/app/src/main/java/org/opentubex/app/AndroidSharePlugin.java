package org.opentubex.app;

import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.widget.Toast;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

import java.lang.ref.WeakReference;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "AndroidShare")
public class AndroidSharePlugin extends Plugin {
    static final String QUEUED_EVENT = "shareActionsQueued";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    // The package manager writes its state to disk. One queue applies the
    // settings in order, so the latest ones win.
    private static final ExecutorService CONFIGURATION = Executors.newSingleThreadExecutor();
    private static WeakReference<AndroidSharePlugin> active = new WeakReference<>(null);

    @Override
    public void load() {
        synchronized (AndroidSharePlugin.class) {
            active = new WeakReference<>(this);
        }
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (AndroidSharePlugin.class) {
            if (active.get() == this) active.clear();
        }
        super.handleOnDestroy();
    }

    /**
     * Tells a loaded renderer that the share menu queued actions.
     * @return whether one listens for them
     */
    static boolean notifyQueued() {
        AndroidSharePlugin plugin = listening();
        if (plugin != null) plugin.notifyListeners(QUEUED_EVENT, new JSObject());
        return plugin != null;
    }

    /** Whether a loaded renderer still listens for queued actions. */
    static boolean isListening() { return listening() != null; }

    private static AndroidSharePlugin listening() {
        AndroidSharePlugin plugin;
        synchronized (AndroidSharePlugin.class) {
            plugin = active.get();
        }
        return plugin != null && plugin.hasListeners(QUEUED_EVENT) ? plugin : null;
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        if (!Intent.ACTION_SEND.equals(intent.getAction()) || !"text/plain".equals(intent.getType())) {
            return;
        }
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (text == null || text.length() == 0) {
            return;
        }
        // Capacitor also delivers the initial launch intent here. Retain it until
        // the renderer subscribes, and prevent Activity recreation from replaying it.
        intent.removeExtra(Intent.EXTRA_TEXT);
        notifyListeners("sharedText", new JSObject().put("text", text.toString()), true);
    }

    @PluginMethod
    public void pendingActions(PluginCall call) {
        call.resolve(new JSObject().put("actions", ShareActions.list(getContext())));
    }

    /** Removes a finished action from the queue, and shows its message over any app. */
    @PluginMethod
    public void completeAction(PluginCall call) {
        String id = call.getString("id");
        if (id == null || id.isEmpty()) {
            call.reject("An action ID is required");
            return;
        }
        ShareActions.remove(getContext(), id);
        String message = call.getString("message");
        if (message != null && !message.isEmpty()) showMessage(getContext(), message);
        call.resolve();
    }

    @PluginMethod
    public void configureActions(PluginCall call) {
        boolean watchLater = Boolean.TRUE.equals(call.getBoolean("watchLater", true));
        boolean downloads = Boolean.TRUE.equals(call.getBoolean("downloads", true));
        String scope = call.getString("scope");
        // Missing until the playlists loaded, which keeps the last ones.
        JSObject notificationButtons = call.getObject("notificationButtons");
        Context context = getContext();
        CONFIGURATION.execute(() -> {
            ShareActions.setScope(context, scope);
            if (notificationButtons != null) {
                try {
                    ShareActions.setNotificationButtons(context, notificationButtons, scope);
                } catch (JSONException error) {
                    android.util.Log.w("OpenTubeXShare", "Unable to save the notification buttons", error);
                }
            }
            ShareActions.configure(context, watchLater, downloads);
        });
        call.resolve();
    }

    private static void showMessage(Context context, String message) {
        Context application = context.getApplicationContext();
        // Android shows text toasts of apps out of view as well.
        MAIN.post(() -> Toast.makeText(application, message, Toast.LENGTH_LONG).show());
    }
}
