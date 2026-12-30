package org.opentubex.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Opens media files of this device, see {@link LocalFiles}. */
@CapacitorPlugin(name = "LocalFiles")
public class LocalFilesPlugin extends Plugin {
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private interface Operation { JSONObject run() throws IOException, JSONException; }

    @Override
    protected void handleOnDestroy() {
        executor.shutdown();
        super.handleOnDestroy();
    }

    private void run(PluginCall call, Operation operation) {
        try {
            executor.submit(() -> {
                try {
                    call.resolve(JSObject.fromJSONObject(operation.run()));
                } catch (Exception error) {
                    // Its message can name the file
                    call.reject(error.getClass().getSimpleName());
                }
            });
        } catch (RejectedExecutionException error) {
            // The renderer can still send calls while its activity is being destroyed.
            call.reject("The app is closing");
        }
    }

    private LocalFiles files() { return LocalFiles.get(getContext()); }

    /** Some TVs have no app to choose files with, only a stub that says so. */
    @PluginMethod
    public void canChoose(PluginCall call) {
        ComponentName picker = chooserIntent(false).resolveActivity(getContext().getPackageManager());
        call.resolve(new JSObject().put("value", picker != null && !picker.getPackageName().endsWith(".frameworkpackagestubs")));
    }

    private static Intent chooserIntent(boolean multiple) {
        // Android has no type for some of the files, which some file managers then hide
        return new Intent(Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("*/*")
            .putExtra(Intent.EXTRA_MIME_TYPES, new String[] {
                "video/*", "audio/*", "application/ogg", "application/x-matroska", "application/x-subrip", "text/vtt", "text/x-ssa"
            })
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
    }

    @PluginMethod
    public void choose(PluginCall call) {
        boolean folder = Boolean.TRUE.equals(call.getBoolean("folder", false));
        Intent intent = folder ? new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE) : chooserIntent(Boolean.TRUE.equals(call.getBoolean("multiple", true)));
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, folder ? "folderChosen" : "filesChosen");
    }

    private static JSONObject result(List<JSONObject> files) throws JSONException {
        return new JSONObject().put("files", new JSONArray(files));
    }

    @ActivityCallback
    private void filesChosen(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getResultCode() == Activity.RESULT_OK ? result.getData() : null;
        run(call, () -> {
            if (data == null) return new JSONObject();
            Set<Uri> uris = new LinkedHashSet<>();
            ClipData clip = data.getClipData();
            for (int i = 0; clip != null && i < clip.getItemCount(); i++) uris.add(clip.getItemAt(i).getUri());
            if (data.getData() != null) uris.add(data.getData());
            List<JSONObject> files = new ArrayList<>();
            for (Uri uri : uris) {
                JSONObject file = files().add(uri);
                if (file != null && LocalFiles.isMedia(file.getString("name"), file.optString("type"), extensions(call))) files.add(file);
            }
            return result(files);
        });
    }

    @ActivityCallback
    private void folderChosen(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri tree = result.getResultCode() == Activity.RESULT_OK && result.getData() != null ? result.getData().getData() : null;
        run(call, () -> tree == null ? new JSONObject() : result(files().addFolder(tree, extensions(call))));
    }

    private static Set<String> extensions(PluginCall call) throws JSONException {
        return new HashSet<>(call.getArray("extensions").toList());
    }

    @PluginMethod
    public void open(PluginCall call) {
        run(call, () -> new JSONObject().putOpt("file", files().open(call.getString("id"))));
    }

    @PluginMethod
    public void remember(PluginCall call) {
        run(call, () -> {
            files().remember(call.getArray("ids").toList(), call.getArray("kept").toList());
            return new JSONObject();
        });
    }

    @PluginMethod
    public void keepOnly(PluginCall call) {
        run(call, () -> {
            files().keepOnly(call.getArray("ids").toList());
            return new JSONObject();
        });
    }

    /** Capacitor also delivers the initial launch intent here. The event waits until the renderer subscribes. */
    @Override
    protected void handleOnNewIntent(Intent intent) {
        Uri uri = LocalFiles.getOpenedFile(getContext(), intent);
        if (uri == null) return;
        executor.submit(() -> {
            try {
                JSONObject file = files().add(uri);
                notifyListeners("opened", JSObject.fromJSONObject(result(file == null ? List.of() : List.of(file))), true);
            } catch (JSONException error) {
                android.util.Log.w("OpenTubeXFiles", "Unable to open a file from another app");
            }
        });
    }
}
