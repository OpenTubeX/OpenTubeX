package org.opentubex.app;

import java.net.URI;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

/** Converts only YouTube's browser cookies into yt-dlp's Netscape cookie format. */
final class YouTubeSessionCookies {
    /**
     * Google's domains from https://www.google.com/supported_domains. After the
     * password, a sign-in also passes the account's country domain. Listed one
     * by one, as not every google.* domain has to belong to Google.
     */
    private static final Set<String> GOOGLE_DOMAINS = new HashSet<>(Arrays.asList((
        "ad ae al am as at az ba be bf bg bi bj bs bt by ca cat cd cf cg ch ci cl cm cn com cv cz de dj dk dm " +
        "dz ee es fi fm fr ga ge gg gl gm gr gy hn hr ht hu ie im iq is it je jo kg ki kz la li lk lt lu lv " +
        "md me mg mk ml mn mu mv mw ne nl no nr nu pl pn ps pt ro rs ru rw sc se sh si sk sm sn so sr st td " +
        "tg tl tm tn to tt vu ws com.af com.ag com.ar com.au com.bd com.bh com.bn com.bo com.br com.bz com.co " +
        "com.cu com.cy com.do com.ec com.eg com.et com.fj com.gh com.gi com.gt com.hk com.jm com.kh com.kw " +
        "com.lb com.ly com.mm com.mt com.mx com.my com.na com.ng com.ni com.np com.om com.pa com.pe com.pg " +
        "com.ph com.pk com.pr com.py com.qa com.sa com.sb com.sg com.sl com.sv com.tj com.tr com.tw com.ua " +
        "com.uy com.vc com.vn co.ao co.bw co.ck co.cr co.id co.il co.in co.jp co.ke co.kr co.ls co.ma co.mz " +
        "co.nz co.th co.tz co.ug co.uk co.uz co.ve co.vi co.za co.zm co.zw").split(" ")));
    // Besides the sign-in itself: the cookie notice, and the pages that ask for
    // recovery details or a passkey before the sign-in continues
    private static final Set<String> GOOGLE_LOGIN_HOSTS = new HashSet<>(Arrays.asList(
        "consent.google.com", "gds.google.com", "myaccount.google.com"));

    static boolean isYouTube(String url) {
        return allowedHost(url, false);
    }

    static boolean canNavigate(String url) {
        return allowedHost(url, true);
    }

    private static boolean allowedHost(String url, boolean login) {
        try {
            // URI rejects characters that browsers leave in queries, such as "|"
            URI uri = new URI(url.split("[?#]", 2)[0]);
            String host = uri.getHost();
            if (!"https".equalsIgnoreCase(uri.getScheme()) || host == null ||
                uri.getRawUserInfo() != null || (uri.getPort() != -1 && uri.getPort() != 443)) return false;
            host = host.toLowerCase(java.util.Locale.ROOT);
            return host.equals("youtube.com") || host.endsWith(".youtube.com") ||
                (login && (GOOGLE_LOGIN_HOSTS.contains(host) ||
                    (host.startsWith("accounts.google.") && GOOGLE_DOMAINS.contains(host.substring("accounts.google.".length())))));
        } catch (Exception error) { return false; }
    }

    static String serialize(String header) {
        if (header == null || header.isBlank() || header.length() > 1024 * 1024 ||
            header.indexOf('\n') >= 0 || header.indexOf('\r') >= 0 || header.indexOf('\t') >= 0) {
            throw new IllegalArgumentException("Invalid YouTube cookies");
        }
        Map<String, String> cookies = new LinkedHashMap<>();
        for (String cookie : header.split(";")) {
            int separator = cookie.indexOf('=');
            if (separator < 1) continue;
            String name = cookie.substring(0, separator).trim();
            String value = cookie.substring(separator + 1).trim();
            if (!name.matches("[!#$%&'*+.^_`|~0-9A-Za-z-]+")) continue;
            cookies.put(name, value);
        }
        if (cookies.isEmpty()) throw new IllegalArgumentException("No YouTube cookies");
        StringBuilder result = new StringBuilder("# Netscape HTTP Cookie File\n");
        cookies.forEach((name, value) -> result.append(".youtube.com\tTRUE\t/\tTRUE\t0\t")
            .append(name).append('\t').append(value).append('\n'));
        return result.toString();
    }
}
