package org.opentubex.app;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkInfo;
import android.os.Build;
import android.telephony.PhoneStateListener;
import android.telephony.ServiceState;
import android.telephony.SubscriptionManager;
import android.telephony.TelephonyManager;

/**
 * Whether the network is a roaming one. Android 8 has no capability for that, and updates the
 * roaming state of a connected network without a network callback, so this follows the service
 * state of the mobile data SIM there. Main thread only, apart from {@link #isRoaming}.
 */
@SuppressWarnings("deprecation")
final class NetworkRoaming {
    interface Listener {
        /** @param capabilities those of the mobile network that is connected */
        void onRoamingChanged(NetworkCapabilities capabilities, boolean roaming);
    }

    private final Context context;
    private final Listener listener;
    private PhoneStateListener stateListener;
    private TelephonyManager telephonyManager;
    private int subscriptionId = SubscriptionManager.INVALID_SUBSCRIPTION_ID;

    NetworkRoaming(Context context, Listener listener) {
        this.context = context;
        this.listener = listener;
    }

    static boolean isRoaming(Context context, Network network, NetworkCapabilities capabilities) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return !capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_ROAMING);
        }
        // Only the deprecated network info knows.
        NetworkInfo info = context.getSystemService(ConnectivityManager.class).getNetworkInfo(network);
        return info != null && info.isRoaming();
    }

    /** Called again for every new default network, as switching the mobile data SIM changes it. */
    void listen() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) return;
        int dataSubscriptionId = SubscriptionManager.getDefaultDataSubscriptionId();
        if (telephonyManager != null) {
            if (dataSubscriptionId == subscriptionId) return;
            stop();
        }
        subscriptionId = dataSubscriptionId;
        telephonyManager = context.getSystemService(TelephonyManager.class).createForSubscriptionId(subscriptionId);
        // A listener belongs to the SIM of the telephony manager it first listens with
        stateListener = new PhoneStateListener() {
            @Override
            public void onServiceStateChanged(ServiceState serviceState) {
                ConnectivityManager connectivityManager = context.getSystemService(ConnectivityManager.class);
                Network network = connectivityManager.getActiveNetwork();
                NetworkCapabilities capabilities = network == null ? null : connectivityManager.getNetworkCapabilities(network);
                if (capabilities == null || !capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) return;
                listener.onRoamingChanged(capabilities, serviceState.getRoaming());
            }
        };
        telephonyManager.listen(stateListener, PhoneStateListener.LISTEN_SERVICE_STATE);
    }

    void stop() {
        if (telephonyManager != null) telephonyManager.listen(stateListener, PhoneStateListener.LISTEN_NONE);
        telephonyManager = null;
    }
}
