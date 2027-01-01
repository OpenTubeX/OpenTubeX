package org.opentubex.bridge;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.widget.Toast;

/** Opens the links meant for the official YouTube app in OpenTubeX. */
public final class BridgeActivity extends Activity {
    /** The first one installed opens the link. Keep in step with the queries in the manifest. */
    private static final String[] APPS = {
        "org.opentubex.app",
        "org.opentubex.app.lite",
        "org.opentubex.app.nightly",
        "org.opentubex.app.nightly.lite",
        "org.opentubex.app.alpha",
        "org.opentubex.app.dev",
        "org.opentubex.app.dev.lite",
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Intent target = findTarget(getIntent().getData());
        if (target == null) {
            Toast.makeText(this, R.string.app_missing, Toast.LENGTH_LONG).show();
        } else {
            startActivity(target);
        }
        finish();
    }

    private Intent findTarget(Uri link) {
        PackageManager packages = getPackageManager();
        for (String app : APPS) {
            Intent launch = packages.getLaunchIntentForPackage(app);
            if (launch == null) continue;
            if (link != null) {
                // OpenTubeX only declares https links. The launcher's extras stay behind.
                Intent view = new Intent(Intent.ACTION_VIEW, link.buildUpon().scheme("https").build())
                    .setPackage(app)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (view.resolveActivity(packages) != null) return view;
            }
            // Without a link, or with one to a page that OpenTubeX doesn't have
            return launch;
        }
        return null;
    }
}
