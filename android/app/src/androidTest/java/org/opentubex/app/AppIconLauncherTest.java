package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.fail;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.net.Uri;

import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

/** What launchers see of the app icons, and starts from there. */
@RunWith(AndroidJUnit4.class)
public class AppIconLauncherTest {
    @Test
    public void missingLauncherIconDoesNotPreventStartup() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String original = AppIconPlugin.current(context);
        try {
            for (ActivityInfo alias : AppIconPlugin.aliases(context)) {
                context.getPackageManager().setComponentEnabledSetting(
                    new ComponentName(context.getPackageName(), alias.name),
                    PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP);
            }
            try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
                assertEquals(Lifecycle.State.RESUMED, scenario.getState());
            }
        } finally {
            AppIconPlugin.select(context, original);
        }
    }

    @Test
    public void presetsKeepExactlyOneLauncherAndPreserveDeepLinks() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String original = AppIconPlugin.current(context);
        PackageManager manager = context.getPackageManager();
        try {
            for (ActivityInfo alias : AppIconPlugin.aliases(context)) {
                String name = alias.name.substring(alias.name.lastIndexOf('.') + 1);
                AppIconPlugin.select(context, name);
                assertEquals(name, AppIconPlugin.current(context));
                Intent launcher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
                    .setPackage(context.getPackageName());
                assertEquals(1, manager.queryIntentActivities(launcher, 0).size());
                assertEquals(alias.name, manager.getLaunchIntentForPackage(context.getPackageName()).getComponent().getClassName());
                // Android TV and Google TV list the app once, with the selected preset.
                Intent tvLauncher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LEANBACK_LAUNCHER)
                    .setPackage(context.getPackageName());
                assertEquals(1, manager.queryIntentActivities(tvLauncher, 0).size());
                assertEquals(alias.name, manager.getLeanbackLaunchIntentForPackage(context.getPackageName()).getComponent().getClassName());
                assertNotEquals(PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                    manager.getComponentEnabledSetting(new ComponentName(context, MainActivity.class)));
                Intent link = new Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/watch?v=test"))
                    .addCategory(Intent.CATEGORY_BROWSABLE).setPackage(context.getPackageName());
                assertEquals(MainActivity.class.getName(), manager.resolveActivity(link, 0).activityInfo.name);
            }
            String before = AppIconPlugin.current(context);
            try {
                AppIconPlugin.select(context, "not-a-preset");
                fail("Unknown presets must be rejected");
            } catch (IllegalArgumentException expected) {
                assertEquals(before, AppIconPlugin.current(context));
            }
            AppIconPlugin.select(context, "default");
            assertEquals("default", AppIconPlugin.current(context));
        } finally {
            AppIconPlugin.select(context, original);
        }
    }
}
