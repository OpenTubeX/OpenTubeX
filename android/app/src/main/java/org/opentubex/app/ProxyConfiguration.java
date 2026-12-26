package org.opentubex.app;

import java.net.IDN;
import java.util.Arrays;

/** Immutable routing policy. An invalid enabled configuration blocks networking. */
record ProxyConfiguration(boolean enabled, String protocol, String hostname, int port, String username, String password) {
    ProxyConfiguration(boolean enabled, String protocol, String hostname, String port,
                       String username, String password) {
        this(enabled, protocol, hostname, parsePort(port), username, password);
    }

    private static int parsePort(String port) {
        try { return Integer.parseInt(port); } catch (NumberFormatException error) { return 0; }
    }

    /** Leaves out the password, so that a log never shows it. */
    @Override public String toString() { return protocol + "://" + hostname + ":" + port; }

    void validate() {
        if (!enabled) return;
        if (!Arrays.asList("http", "https", "socks4", "socks5").contains(protocol) ||
            hostname.trim().isEmpty() || hostname.matches(".*[\\s/@?#\\\\].*") ||
            port < 1 || port > 65535 || username.indexOf('\0') >= 0 || password.indexOf('\0') >= 0) {
            throw new IllegalArgumentException("Invalid proxy configuration");
        }
        if (!hostname.contains(":")) IDN.toASCII(hostname);
    }
}
