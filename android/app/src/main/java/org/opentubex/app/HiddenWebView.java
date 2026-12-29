package org.opentubex.app;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import com.getcapacitor.CapacitorWebView;

/** The WebView of a page that never shows. Without a window, Chromium would treat it as hidden and throttle its timers. */
final class HiddenWebView extends CapacitorWebView {
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    HiddenWebView(Context context) {
        super(context, null);
        AndroidProxy.protectWebView(this);
        onWindowVisibilityChanged(VISIBLE);
    }

    // Android keeps what is posted to a view until the view is attached to a
    // window, which never happens here. Capacitor loads pages of other folders
    // than its default one this way.
    @Override
    public boolean post(Runnable action) {
        return MAIN.post(action);
    }

    @Override
    public boolean postDelayed(Runnable action, long delayMillis) {
        return MAIN.postDelayed(action, delayMillis);
    }
}
