package org.opentubex.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.os.Bundle;

import java.util.List;

/** Plays the newest downloads offline; the row count follows the widget's height. */
public class RecentDownloadsWidgetProvider extends AppWidgetProvider {
    @Override
    public void onEnabled(Context context) {
        HomeWidgets.saveWaiting(List.of(RecentDownloadsWidgetProvider.class));
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        HomeWidgets.draw(() -> {
            for (int id : ids) manager.updateAppWidget(id, HomeWidgets.recentDownloads(context, manager.getAppWidgetOptions(id)));
        });
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        manager.updateAppWidget(id, HomeWidgets.recentDownloads(context, options));
    }
}
