package org.opentubex.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.text.SpannableString;
import androidx.test.platform.app.InstrumentationRegistry;
import com.getcapacitor.JSObject;
import java.util.List;
import java.util.stream.Collectors;
import org.json.JSONArray;
import org.junit.Test;
import static org.junit.Assert.*;

public class AndroidSharePluginTest {
    private static class Receiver extends AndroidSharePlugin {
        int deliveries;
        JSObject shared;

        @Override
        protected void notifyListeners(String name, JSObject data, boolean retained) {
            assertEquals("sharedText", name);
            assertTrue("Cold-start shares must wait for the renderer listener", retained);
            deliveries++;
            shared = data;
        }
    }

    @Test public void appearsAsATextShareTarget() {
        android.content.Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        Intent intent = new Intent(Intent.ACTION_SEND).setType("text/plain").setPackage(context.getPackageName());
        List<ResolveInfo> activities = context.getPackageManager().queryIntentActivities(intent, 0);
        assertTrue(activities.stream().anyMatch(info -> info.activityInfo.name.equals(MainActivity.class.getName())));
        assertTrue(context.getPackageManager().queryIntentActivities(intent.setType("image/png"), 0).isEmpty());
    }

    @Test public void consumesPlainAndStyledTextOnceButAcceptsRepeatedShares() {
        Receiver receiver = new Receiver();
        String text = "Video title\nhttps://youtu.be/abcdefghijk?t=42";
        Intent intent = new Intent(Intent.ACTION_SEND).setType("text/plain")
            .putExtra(Intent.EXTRA_TEXT, new SpannableString(text));
        receiver.handleOnNewIntent(intent);
        assertEquals(text, receiver.shared.getString("text"));
        assertFalse(intent.hasExtra(Intent.EXTRA_TEXT));
        receiver.handleOnNewIntent(intent);
        assertEquals(1, receiver.deliveries);
        receiver.handleOnNewIntent(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text));
        assertEquals(2, receiver.deliveries);
    }

    @Test public void ignoresOtherIntentsAndDoesNotAlterViewLinks() {
        Receiver receiver = new Receiver();
        Intent view = new Intent(Intent.ACTION_VIEW, Uri.parse("https://youtu.be/abcdefghijk"));
        receiver.handleOnNewIntent(view);
        receiver.handleOnNewIntent(new Intent(Intent.ACTION_SEND).setType("image/png"));
        receiver.handleOnNewIntent(new Intent(Intent.ACTION_SEND_MULTIPLE).setType("text/plain"));
        receiver.handleOnNewIntent(new Intent(Intent.ACTION_SEND).setType("text/plain"));
        assertEquals(0, receiver.deliveries);
        assertEquals("https://youtu.be/abcdefghijk", view.getData().toString());
    }

    private static List<String> textShareTargets(Context context) {
        Intent intent = new Intent(Intent.ACTION_SEND).setType("text/plain").setPackage(context.getPackageName());
        return context.getPackageManager().queryIntentActivities(intent, 0).stream()
            .map(info -> info.activityInfo.name).collect(Collectors.toList());
    }

    @Test public void shareMenuEntriesFollowThePlaylistAndDownloadSettings() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String prefix = MainActivity.class.getPackage().getName();
        try {
            ShareActions.configure(context, true, true);
            List<String> targets = textShareTargets(context);
            for (String alias : List.of(".ShareToFavoritesActivity", ".ShareToWatchLaterActivity", ".ShareToQueueActivity")) {
                assertTrue(alias, targets.contains(prefix + alias));
            }
            assertFalse(targets.contains(prefix + ".ShareToPlaylistActivity"));
            assertEquals(BuildConfig.BUNDLES_YT_DLP, targets.contains(prefix + ".ShareDownloadActivity"));
            // The app's own entry still opens the shared link.
            assertTrue(targets.contains(MainActivity.class.getName()));

            ShareActions.configure(context, false, false);
            targets = textShareTargets(context);
            assertTrue(targets.contains(prefix + ".ShareToPlaylistActivity"));
            assertFalse(targets.contains(prefix + ".ShareToWatchLaterActivity"));
            assertFalse(targets.contains(prefix + ".ShareDownloadActivity"));
        } finally {
            ShareActions.configure(context, true, true);
        }
    }

    @Test public void shareMenuEntriesQueueTheirActionUntilARendererCompletesIt() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String prefix = MainActivity.class.getPackage().getName();
        assertEquals(ShareActions.FAVORITES, ShareActions.actionOf(context, new ComponentName(context, prefix + ".ShareToFavoritesActivity")));
        assertEquals(ShareActions.PLAYLIST, ShareActions.actionOf(context, new ComponentName(context, prefix + ".ShareToPlaylistActivity")));
        assertNull(ShareActions.actionOf(context, new ComponentName(context, MainActivity.class.getName())));
        assertNull(ShareActions.actionOf(context, new ComponentName("org.example", prefix + ".ShareToFavoritesActivity")));

        JSONArray leftover = ShareActions.list(context);
        for (int i = 0; i < leftover.length(); i++) {
            ShareActions.remove(context, leftover.getJSONObject(i).getString("id"));
        }
        assertFalse(ShareActions.add(context, "delete", "https://youtu.be/abcdefghijk"));
        assertFalse(ShareActions.add(context, ShareActions.QUEUE, ""));
        // Actions run in the data of the profile the app showed when they were queued.
        ShareActions.setScope(context, "separate-profile");
        try {
            assertTrue(ShareActions.add(context, ShareActions.QUEUE, "https://youtu.be/abcdefghijk"));
        } finally {
            ShareActions.setScope(context, null);
        }
        JSONArray actions = ShareActions.list(context);
        assertEquals(1, actions.length());
        assertEquals(ShareActions.QUEUE, actions.getJSONObject(0).getString("action"));
        assertEquals("separate-profile", actions.getJSONObject(0).getString("scope"));
        // The app's renderer, which now shows the shared data, leaves it for that profile.
        assertTrue(ShareActions.awaitEmpty(context, true, 0, () -> false));
        assertFalse(ShareActions.awaitEmpty(context, false, 0, () -> false));
        // Hidden renderers stop retrying an action they could not finish, which
        // then waits for the app.
        for (int attempt = 0; attempt < ShareActions.MAXIMUM_HIDDEN_ATTEMPTS; attempt++) {
            assertTrue(ShareActions.needsHiddenAttempt(context));
            assertTrue(ShareActions.beginHiddenAttempt(context));
        }
        assertTrue(actions.getJSONObject(0).getBoolean("runsHidden"));
        assertTrue(ShareActions.list(context).getJSONObject(0).getBoolean("runsHidden"));
        assertFalse(ShareActions.needsHiddenAttempt(context));
        // A periodic renderer, which counts an attempt too, skips it.
        assertFalse(ShareActions.beginHiddenAttempt(context));
        assertFalse(ShareActions.list(context).getJSONObject(0).getBoolean("runsHidden"));
        // So does one that a later share starts.
        assertTrue(ShareActions.add(context, ShareActions.FAVORITES, "https://youtu.be/abcdefghijk"));
        assertTrue(ShareActions.beginHiddenAttempt(context));
        JSONArray queued = ShareActions.list(context);
        assertEquals(2, queued.length());
        assertFalse(queued.getJSONObject(0).getBoolean("runsHidden"));
        assertTrue(queued.getJSONObject(1).getBoolean("runsHidden"));
        ShareActions.remove(context, queued.getJSONObject(1).getString("id"));
        ShareActions.remove(context, actions.getJSONObject(0).getString("id"));
        assertTrue(ShareActions.isEmpty(context));
        assertTrue(ShareActions.awaitEmpty(context, false, 0, () -> false));
    }
}
