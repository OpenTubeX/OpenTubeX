package org.opentubex.app;

import android.Manifest;
import android.os.Build;
import android.net.IpPrefix;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import java.net.InetAddress;
import java.net.Inet6Address;
import java.net.UnknownHostException;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import okhttp3.HttpUrl;

@CapacitorPlugin(name = "AndroidLocalNetwork", permissions = {
    @Permission(alias = "localNetwork", strings = { Manifest.permission.ACCESS_LOCAL_NETWORK })
})
public final class AndroidLocalNetworkPlugin extends Plugin {
    private final ExecutorService worker = new ThreadPoolExecutor(2, 2, 0L, TimeUnit.MILLISECONDS,
        new ArrayBlockingQueue<>(64));

    @Override protected void handleOnDestroy() { worker.shutdownNow(); }

    @PluginMethod public void checkAccess(PluginCall call) {
        if (Build.VERSION.SDK_INT < 37 || getPermissionState("localNetwork") == PermissionState.GRANTED) {
            call.resolve(new JSObject().put("required", false));
            return;
        }
        try {
            worker.execute(() -> {
                try { checkAccessOnWorker(call); }
                catch (Exception error) { call.reject("Unable to check local access", error); }
            });
        } catch (RejectedExecutionException error) {
            call.reject("Too many pending local access checks");
        }
    }

    private void checkAccessOnWorker(PluginCall call) {
        String host = call.getString("hostname");
        String rawUrl = call.getString("url");
        if (rawUrl != null) {
            HttpUrl url = HttpUrl.parse(rawUrl);
            if (url == null) { call.reject("Invalid network URL"); return; }
            host = url.host();
            if (!call.getBoolean("direct", false)) host = AndroidProxy.connectionHost(url.uri());
        }
        // Casting discovery always needs LAN access. HTTP follows the configured
        // proxy, so never resolve a destination that belongs to the proxy's DNS.
        boolean required = host == null;
        if (host != null) {
            String normalizedHost = host.endsWith(".") ? host.substring(0, host.length() - 1) : host;
            if (normalizedHost.toLowerCase(Locale.ROOT).endsWith(".local")) required = true;
            else try {
                LinkProperties vpn = activeVpn();
                for (InetAddress address : InetAddress.getAllByName(host)) {
                    if (vpn != null && isRoutedThrough(address, vpn)
                        ? needsAccessOverVpn(address, vpn.getLinkAddresses().stream()
                            .map(link -> new IpPrefix(link.getAddress(), link.getPrefixLength())).toList())
                        : isLocalNetwork(address) || isOnLinkIpv6(address)) { required = true; break; }
                }
            } catch (UnknownHostException ignored) {
                // Preserve the HTTP client's existing DNS errors and retry policy.
            }
        }
        call.resolve(new JSObject().put("required", required));
    }

    static boolean isLocalNetwork(InetAddress address) {
        if (address.isLoopbackAddress() || address.isAnyLocalAddress()) return false;
        byte[] bytes = address.getAddress();
        // Include Android's CGNAT and IPv4 limited-broadcast ranges.
        return address.isSiteLocalAddress() || address.isLinkLocalAddress() || address.isMulticastAddress() ||
            (bytes.length == 4 && bytes[0] == 100 && (bytes[1] & 0xc0) == 0x40) ||
            (bytes.length == 4 && bytes[0] == -1 && bytes[1] == -1 && bytes[2] == -1 && bytes[3] == -1) ||
            (bytes.length == 16 && (bytes[0] & 0xfe) == 0xfc);
    }

    /**
     * Android restricts a VPN interface only within its own subnets, although its documentation excludes VPNs.
     * Tailscale's single-address subnets leave its whole network open, while a WireGuard 10.8.0.2/24 restricts 10.8.0.0/24.
     */
    static boolean needsAccessOverVpn(InetAddress address, List<IpPrefix> vpnSubnets) {
        return (address instanceof Inet6Address || isLocalNetwork(address)) &&
            vpnSubnets.stream().anyMatch(subnet -> subnet.contains(address));
    }

    /** The VPN that carries this app's traffic, or null. */
    private LinkProperties activeVpn() {
        ConnectivityManager manager = getContext().getSystemService(ConnectivityManager.class);
        if (manager == null) return null;
        var network = manager.getActiveNetwork();
        var capabilities = manager.getNetworkCapabilities(network);
        return capabilities != null && capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
            ? manager.getLinkProperties(network) : null;
    }

    /** A VPN can leave out addresses, such as the Wi-Fi network's, with a more specific route that is not unicast. */
    private static boolean isRoutedThrough(InetAddress address, LinkProperties vpn) {
        if (address.isLinkLocalAddress()) return false;
        RouteInfo best = null;
        for (RouteInfo route : vpn.getRoutes()) {
            if (route.matches(address) && (best == null ||
                route.getDestination().getPrefixLength() > best.getDestination().getPrefixLength())) best = route;
        }
        return best != null && best.getType() == RouteInfo.RTN_UNICAST;
    }

    static boolean isOnLinkIpv6(InetAddress address, IpPrefix destination, boolean hasGateway) {
        return address instanceof Inet6Address && !address.isLoopbackAddress() && !address.isAnyLocalAddress() &&
            !hasGateway && destination.getPrefixLength() > 0 && destination.contains(address);
    }

    private boolean isOnLinkIpv6(InetAddress address) {
        if (!(address instanceof Inet6Address) || address.isLoopbackAddress() || address.isAnyLocalAddress()) return false;
        ConnectivityManager manager = getContext().getSystemService(ConnectivityManager.class);
        if (manager == null) return false;
        var network = manager.getActiveNetwork();
        if (network == null) return false;
        var capabilities = manager.getNetworkCapabilities(network);
        if (capabilities == null || capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN) ||
            !(capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) return false;
        var properties = manager.getLinkProperties(network);
        if (properties == null) return false;
        for (RouteInfo route : properties.getRoutes()) {
            if (route.getType() == RouteInfo.RTN_UNICAST &&
                isOnLinkIpv6(address, route.getDestination(), route.hasGateway())) return true;
        }
        return false;
    }
}
