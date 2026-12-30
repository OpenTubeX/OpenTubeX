package org.opentubex.app;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

/**
 * Receives the share menu's entries that save a video, add it to the queue or
 * download it. It queues the action for a renderer and finishes right away, so
 * the app the user shared from stays in front.
 */
public class ShareActionActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // A recreated activity must not queue its share again.
        if (savedInstanceState == null) queue(getIntent());
        finish();
    }

    private void queue(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction()) || !"text/plain".equals(intent.getType())) return;
        String action = ShareActions.actionOf(this, intent.getComponent());
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (action == null || text == null) return;
        if (ShareActions.add(this, action, text.toString(), false)) {
            ShareActionWorker.enqueue(this);
            return;
        }
        // The app's own entry opens text the queue rejects, such as a long
        // one, and tells what it found in it.
        startActivity(new Intent(Intent.ACTION_SEND)
            .setClass(this, MainActivity.class)
            .setType("text/plain")
            .putExtra(Intent.EXTRA_TEXT, text)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }
}
