package org.opentubex.app;

import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.IntentSender;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;

import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import androidx.core.content.IntentCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Updates the app from its GitHub releases or F-Droid repository: downloads the APK the renderer
 * picked, verifies it, and installs it through a PackageInstaller session.
 */
@CapacitorPlugin(name = "AppUpdate")
public final class AppUpdatePlugin extends Plugin {
    private static final long PROGRESS_INTERVAL_MS = 250;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Object lock = new Object();
    private PluginCall installCall;
    private int sessionId = -1;
    /** Whether the session was handed to Android, which then always reports how it ended. */
    private boolean committed;
    private Intent pendingConfirmation;
    private volatile boolean canceled;
    private volatile HttpURLConnection connection;
    private BroadcastReceiver statusReceiver;

    private String statusAction() {
        return getContext().getPackageName() + ".APP_UPDATE_STATUS";
    }

    /** Verified downloads stay here until they are installed, so a canceled confirmation needs no new download. */
    private File downloads() {
        return new File(getContext().getCacheDir(), "app-update");
    }

    @Override
    public void load() {
        statusReceiver = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) { handleStatus(intent); }
        };
        // PackageInstaller sends the status through the app's own PendingIntent.
        ContextCompat.registerReceiver(getContext(), statusReceiver, new IntentFilter(statusAction()),
            ContextCompat.RECEIVER_NOT_EXPORTED);
        executor.execute(() -> {
            abandonStaleSessions();
            deleteStaleDownloads();
        });
    }

    @Override
    protected void handleOnResume() {
        Intent confirmation;
        synchronized (lock) {
            confirmation = pendingConfirmation;
            pendingConfirmation = null;
        }
        if (confirmation != null) confirm(confirmation);
    }

    @Override
    protected void handleOnDestroy() {
        if (statusReceiver != null) {
            getContext().unregisterReceiver(statusReceiver);
            statusReceiver = null;
        }
        cancelInstall();
        executor.shutdownNow();
    }

    @PluginMethod
    public void getInstallation(PluginCall call) {
        Context context = getContext();
        JSObject result = new JSObject()
            .put("packageName", context.getPackageName())
            .put("abis", new JSArray(Arrays.asList(Build.SUPPORTED_ABIS)));
        String updater = AppUpdates.updater(context);
        if (updater != null) {
            PackageManager packageManager = context.getPackageManager();
            String label = updater;
            try { label = packageManager.getApplicationLabel(packageManager.getApplicationInfo(updater, 0)).toString(); }
            catch (PackageManager.NameNotFoundException ignored) {}
            result.put("updater", new JSObject().put("packageName", updater).put("label", label));
        }
        call.resolve(result);
    }

    /** Opens the app store or updater that keeps this app updated, on the app's page where it has one. */
    @PluginMethod
    public void openUpdater(PluginCall call) {
        Context context = getContext();
        String updater = AppUpdates.updater(context);
        if (updater == null) {
            call.reject("No app store keeps this app updated");
            return;
        }
        PackageManager packageManager = context.getPackageManager();
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + context.getPackageName()))
            .setPackage(updater);
        if (intent.resolveActivity(packageManager) == null) intent = packageManager.getLaunchIntentForPackage(updater);
        if (intent == null) intent = packageManager.getLeanbackLaunchIntentForPackage(updater);
        if (intent == null) {
            call.reject("The app store cannot be opened");
            return;
        }
        Intent target = intent;
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().startActivity(target);
                call.resolve();
            } catch (ActivityNotFoundException error) {
                call.reject("The app store cannot be opened", error);
            }
        });
    }

    /**
     * Downloads, verifies and installs an update. Resolves once Android installed
     * it, which usually stops the app first. Rejects with the codes
     * {@code canceled}, {@code permission}, {@code storage}, {@code download}, {@code verification} and {@code install}.
     */
    @PluginMethod
    public void install(PluginCall call) {
        String url = call.getString("url");
        String sha256 = AppUpdates.sha256(call.getString("digest"));
        long size = call.getData().optLong("size", 0);
        if (!AppUpdates.isUpdateAsset(url) || sha256 == null || size <= 0 || size > AppUpdates.MAX_APK_SIZE) {
            call.reject("Invalid update");
            return;
        }
        synchronized (lock) {
            if (installCall != null) {
                call.reject("An update is already running");
                return;
            }
            installCall = call;
            canceled = false;
        }
        Context context = getContext();
        if (!context.getPackageManager().canRequestPackageInstalls()) {
            try {
                startActivityForResult(call, new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + context.getPackageName())), "installPermissionResult");
                return;
            } catch (ActivityNotFoundException error) {
                // Some TV boxes lack the screen. Android asks while confirming the installation instead.
                getBridge().releaseCall(call);
            }
        }
        startDownload(call);
    }

    @ActivityCallback
    private void installPermissionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        getBridge().releaseCall(call);
        if (canceled) finish(call, null, "canceled", "The update was canceled");
        else if (!getContext().getPackageManager().canRequestPackageInstalls()) {
            finish(call, null, "permission", "OpenTubeX may not install apps");
        } else startDownload(call);
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        cancelInstall();
        call.resolve();
    }

    private void cancelInstall() {
        canceled = true;
        HttpURLConnection current = connection;
        if (current != null) current.disconnect();
        PluginCall call;
        int session;
        boolean settled;
        // The lock orders this against the commit, so the session is either still the app's or Android's.
        synchronized (lock) {
            call = installCall;
            session = sessionId;
            // Android may keep installing a committed session. Its status settles the update either way.
            settled = session != -1 && abandon(session) && !committed;
        }
        if (settled) finish(call, session, "canceled", "The update was canceled");
    }

    /** Abandons a session, freeing the APK copy it holds, and returns whether Android stopped it. */
    private boolean abandon(int session) {
        try {
            getContext().getPackageManager().getPackageInstaller().abandonSession(session);
            return true;
        } catch (RuntimeException error) {
            return false;
        }
    }

    private void startDownload(PluginCall call) {
        PluginWork.execute(executor, call, () -> {
            try {
                File apk = download(call);
                notifyListeners("progress", new JSObject().put("state", "installing"));
                AppUpdates.verifyPackage(getContext(), apk);
                if (canceled) throw new AppUpdates.CanceledException();
                commit(call, apk);
            } catch (AppUpdates.CanceledException error) {
                finish(call, null, "canceled", error.getMessage());
            } catch (AppUpdates.StorageException error) {
                finish(call, null, "storage", error.getMessage());
            } catch (AppUpdates.VerificationException error) {
                finish(call, null, "verification", error.getMessage());
            } catch (IOException error) {
                finish(call, null, "download", error.getMessage());
            } catch (Exception error) {
                finish(call, null, "install", error.getMessage());
            }
        });
    }

    /** Returns the verified APK, downloading it unless an earlier attempt left it behind. */
    private File download(PluginCall call) throws IOException {
        String sha256 = AppUpdates.sha256(call.getString("digest"));
        long size = call.getData().optLong("size", 0);
        File directory = downloads();
        if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("Cannot create " + directory);
        File apk = new File(directory, sha256 + ".apk");
        if (apk.length() == size && sha256.equals(AppUpdates.sha256(apk))) return apk;
        // The installer session copies the download, which Android keeps on the same storage.
        if (directory.getUsableSpace() < size * 2) throw new AppUpdates.StorageException();
        File partial = new File(directory, sha256 + ".part");
        long[] lastProgress = { 0 };
        AppUpdates.download(new URL(call.getString("url")), sha256, size, partial,
            current -> connection = current, () -> canceled, (downloaded, total) -> {
                long now = SystemClock.elapsedRealtime();
                if (now - lastProgress[0] < PROGRESS_INTERVAL_MS && downloaded < total) return;
                lastProgress[0] = now;
                notifyListeners("progress", new JSObject().put("state", "downloading")
                    .put("downloaded", downloaded).put("total", total));
            });
        connection = null;
        if (!partial.renameTo(apk)) throw new IOException("Cannot store the download");
        return apk;
    }

    private void commit(PluginCall call, File apk) throws IOException {
        Context context = getContext();
        PackageInstaller installer = context.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(context.getPackageName());
        params.setSize(apk.length());
        params.setInstallReason(PackageManager.INSTALL_REASON_USER);
        // Android skips the confirmation when this app installed the current version itself.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        }
        int session = installer.createSession(params);
        synchronized (lock) {
            if (canceled || installCall != call) {
                installer.abandonSession(session);
                throw new AppUpdates.CanceledException();
            }
            sessionId = session;
        }
        try (PackageInstaller.Session writer = installer.openSession(session)) {
            try (InputStream input = new FileInputStream(apk); OutputStream output = writer.openWrite("base.apk", 0, apk.length())) {
                byte[] buffer = new byte[64 * 1024];
                int count;
                while ((count = input.read(buffer)) != -1) {
                    if (canceled) throw new AppUpdates.CanceledException();
                    output.write(buffer, 0, count);
                }
                writer.fsync(output);
            }
            Intent status = new Intent(statusAction()).setPackage(context.getPackageName());
            int flags = PendingIntent.FLAG_UPDATE_CURRENT |
                (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
            IntentSender receiver = PendingIntent.getBroadcast(context, session, status, flags).getIntentSender();
            synchronized (lock) {
                if (canceled || sessionId != session) throw new AppUpdates.CanceledException();
                committed = true;
                writer.commit(receiver);
            }
        } catch (IOException | RuntimeException error) {
            abandon(session);
            synchronized (lock) {
                if (sessionId == session) {
                    sessionId = -1;
                    committed = false;
                }
            }
            throw error;
        }
    }

    private void handleStatus(Intent intent) {
        int session = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1);
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        PluginCall call;
        synchronized (lock) {
            if (session == -1 || session != sessionId) return;
            call = installCall;
        }
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirmation = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent.class);
            if (confirmation == null) {
                abandon(session);
                finish(call, session, "install", "Android did not ask to confirm the update");
            } else if (AppVisibility.isVisible()) {
                confirm(confirmation);
            } else {
                // Android blocks activity starts from the background, so ask once the app is back.
                synchronized (lock) { pendingConfirmation = confirmation; }
            }
        } else if (status == PackageInstaller.STATUS_SUCCESS) {
            finish(call, session, null, null);
        } else if (status == PackageInstaller.STATUS_FAILURE_ABORTED || canceled) {
            // Some Android versions report an abandoned session as a failure.
            finish(call, session, "canceled", "The update was canceled");
        } else {
            String message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
            finish(call, session, "install", message == null ? "Android could not install the update" : message);
        }
    }

    private void confirm(Intent confirmation) {
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().startActivity(confirmation);
            } catch (ActivityNotFoundException | SecurityException error) {
                PluginCall call;
                int session;
                synchronized (lock) {
                    call = installCall;
                    session = sessionId;
                }
                if (session != -1) abandon(session);
                finish(call, session, "install", "Android cannot confirm the update");
            }
        });
    }

    /**
     * Settles the running update once. {@code session} is the session the result
     * belongs to, or null for failures before one was created.
     */
    private void finish(PluginCall call, Integer session, String code, String message) {
        synchronized (lock) {
            if (call == null || installCall != call || (session != null && session != sessionId)) return;
            installCall = null;
            sessionId = -1;
            committed = false;
            pendingConfirmation = null;
        }
        connection = null;
        if (code == null) call.resolve();
        else call.reject(message, code);
    }

    /** Deletes downloads that are installed, outdated or incomplete. */
    /**
     * Abandons the sessions of an earlier instance that ended before Android
     * reported them, so a new attempt does not compete with them. Android keeps
     * installing a session it already started.
     */
    private void abandonStaleSessions() {
        for (PackageInstaller.SessionInfo session : getContext().getPackageManager().getPackageInstaller().getMySessions()) {
            abandon(session.getSessionId());
        }
    }

    private void deleteStaleDownloads() {
        File[] files = downloads().listFiles();
        if (files == null) return;
        for (File file : files) {
            try {
                if (file.getName().endsWith(".apk")) {
                    AppUpdates.verifyPackage(getContext(), file);
                    continue;
                }
            } catch (IOException ignored) {}
            file.delete();
        }
    }
}
