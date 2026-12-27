package org.opentubex.app;

import java.io.StringReader;
import java.text.Normalizer;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.regex.PatternSyntaxException;
import javax.xml.parsers.DocumentBuilderFactory;
import org.json.JSONArray;
import org.json.JSONObject;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;
import org.xml.sax.InputSource;

/** Minimal metadata for native download rules; UI parsing remains shared with foreground feeds. */
final class SubscriptionRefreshDownloadMetadata {
    private static final Pattern AGE = Pattern.compile("(\\d+) (second|minute|hour|day|week|month|year)s? ago");

    /**
     * A relative time in the content language, such as "vor (\d+) tagen".
     * @param amount for text that spells out its amount, such as Arabic's "one hour ago", otherwise 0
     * @param loose matches the time unit alone, so also counts such as "12 M views"
     */
    private record RelativeTime(Pattern pattern, long seconds, long amount, boolean loose) {}

    /** The app builds these patterns with the browser's Intl data, which Android's Java lacks. */
    private static volatile List<RelativeTime> relativeTimes = Collections.emptyList();

    static void configureRelativeTimes(JSONArray patterns) {
        List<RelativeTime> parsed = new ArrayList<>();
        if (patterns != null) for (int i = 0; i < patterns.length(); i++) {
            JSONObject pattern = patterns.optJSONObject(i);
            if (pattern == null) continue;
            try {
                parsed.add(new RelativeTime(Pattern.compile(pattern.optString("pattern")), pattern.optLong("seconds"), pattern.optLong("amount", 0), pattern.optBoolean("loose")));
            } catch (PatternSyntaxException ignored) {
                // A pattern Java can't read leaves those times to the app
            }
        }
        relativeTimes = Collections.unmodifiableList(parsed);
    }

    /** The badge of a live premiere in the content language, such as "ESTRENO", normalized */
    private static volatile String premiereBadge = "";

    static void configurePremiereBadge(String badge) {
        premiereBadge = badge == null ? "" : normalize(badge);
    }

    /** Matches the app's normalizeYouTubeText, which the configured patterns expect. */
    static String normalize(String text) {
        String normalized = Normalizer.normalize(text, Normalizer.Form.NFKC);
        StringBuilder result = new StringBuilder(normalized.length());
        normalized.codePoints().forEach(codePoint -> {
            if (Character.isDigit(codePoint)) result.append((char) ('0' + Character.digit(codePoint, 10)));
            // Arabic decimal and group separators
            else if (codePoint == 0x066B) result.append('.');
            else if (codePoint == 0x066C) result.append(',');
            else if (codePoint != 0x200E && codePoint != 0x200F && codePoint != 0x061C) result.appendCodePoint(codePoint);
        });
        return result.toString().replaceAll("[\\p{Zs}\\s]+", " ").toLowerCase(Locale.ROOT).trim();
    }

    static JSONObject forDownloads(JSONObject response, long now) throws Exception {
        return forDownloads(response, now, false);
    }

    /**
     * @param keepLowViews whether RSS entries with zero or one view stay, marked
     *     `lowViews`, for callers that can tell premieres from uploads themselves
     */
    static JSONObject forDownloads(JSONObject response, long now, boolean keepLowViews) throws Exception {
        String format = response.optString("backgroundFormat");
        if (format.isEmpty()) return response;
        JSONArray videos = new JSONArray();
        if (format.equals("rss")) {
            DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
            // Android's XML parser does not support every Xerces feature flag.
            // Feeds need no DTD; reject declarations before parsing any entities.
            String xml = response.getString("text");
            if (xml.contains("<!DOCTYPE") || xml.contains("<!ENTITY")) throw new java.io.IOException("RSS declarations are not supported");
            NodeList entries = factory.newDocumentBuilder().parse(new InputSource(new StringReader(xml))).getElementsByTagName("entry");
            for (int i = 0; i < entries.getLength(); i++) {
                Element entry = (Element) entries.item(i);
                // RSS cannot distinguish zero/one-view premieres from uploaded videos.
                // Leave those to the foreground's existing watch-page enrichment.
                NodeList statistics = entry.getElementsByTagName("media:statistics");
                if (statistics.getLength() == 0) continue;
                boolean lowViews;
                try {
                    lowViews = Long.parseLong(((Element) statistics.item(0)).getAttribute("views")) <= 1;
                } catch (NumberFormatException invalidViews) {
                    continue;
                }
                if (lowViews && !keepLowViews) continue;
                String videoId = text(entry, "yt:videoId");
                String title = text(entry, "title");
                if (videoId.isEmpty() || title.isEmpty()) continue;
                try {
                    videos.put(new JSONObject()
                        .put("videoId", videoId)
                        .put("title", title)
                        .put("author", text(entry, "name"))
                        .put("published", Instant.parse(text(entry, "published")).getEpochSecond())
                        .put("lowViews", lowViews));
                } catch (java.time.format.DateTimeParseException invalidDate) {
                    // A malformed entry must not discard other download candidates.
                }
            }
        } else if (format.equals("local") || format.equals("localPlaylist")) {
            collect(response.getJSONObject("data").opt("contents"), videos, now);
            JSONObject continuation = response.optJSONObject("continuation");
            if (continuation != null) {
                collect(continuation.opt("onResponseReceivedActions"), videos, now);
                collect(continuation.opt("onResponseReceivedEndpoints"), videos, now);
            }
        }
        return new JSONObject().put("videos", videos);
    }

    private static String text(Element entry, String tag) {
        NodeList nodes = entry.getElementsByTagName(tag);
        return nodes.getLength() == 0 ? "" : nodes.item(0).getTextContent();
    }

    static String label(JSONObject value) {
        if (value == null) return "";
        if (value.has("simpleText")) return value.optString("simpleText");
        if (value.has("content")) return value.optString("content");
        StringBuilder result = new StringBuilder();
        JSONArray runs = value.optJSONArray("runs");
        if (runs != null) for (int i = 0; i < runs.length(); i++) result.append(runs.optJSONObject(i).optString("text"));
        return result.toString();
    }

    static long published(String text, long now) {
        return published(text, now, true);
    }

    /** @param loose also match the time unit alone, for text known to be a relative time */
    private static long published(String text, long now, boolean loose) {
        if (!relativeTimes.isEmpty()) {
            String normalized = normalize(text);
            for (RelativeTime time : relativeTimes) {
                if (time.loose && !loose) continue;
                Matcher match = time.pattern.matcher(normalized);
                if (match.find()) return now / 1000 - (time.amount > 0 ? time.amount : Long.parseLong(match.group(1))) * time.seconds;
            }
        }
        Matcher age = AGE.matcher(text);
        if (!age.find()) return 0;
        long seconds;
        switch (age.group(2)) {
            case "second": seconds = 1; break;
            case "minute": seconds = 60; break;
            case "hour": seconds = 3600; break;
            case "day": seconds = 86400; break;
            case "week": seconds = 604800; break;
            case "month": seconds = 2592000; break;
            default: seconds = 31556952;
        }
        return now / 1000 - Long.parseLong(age.group(1)) * seconds;
    }

    private static long duration(String label) {
        if (!label.matches("\\d+(?::\\d+){1,2}")) return 0;
        long seconds = 0;
        for (String part : label.split(":")) seconds = seconds * 60 + Long.parseLong(part);
        return seconds;
    }

    private static void collectLockup(JSONObject lockup, JSONArray videos, long now) throws Exception {
        String type = lockup.optString("contentType");
        if (!type.equals("LOCKUP_CONTENT_TYPE_VIDEO") && !type.equals("LOCKUP_CONTENT_TYPE_SHORT")) return;
        JSONObject metadata = child(lockup, "metadata", "lockupMetadataViewModel");
        JSONObject video = new JSONObject()
            .put("videoId", lockup.optString("contentId"))
            .put("title", label(metadata.optJSONObject("title")))
            .put("published", 0)
            .put("lengthSeconds", 0);
        JSONArray rows = child(metadata, "metadata", "contentMetadataViewModel").optJSONArray("metadataRows");
        List<String> partTexts = new ArrayList<>();
        // The first of several rows is the byline, whose "2 Minute Papers" isn't a time
        List<String> statsTexts = new ArrayList<>();
        int textRows = 0;
        if (rows != null) for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            JSONArray parts = row == null ? null : row.optJSONArray("metadataParts");
            JSONArray badges = row == null ? null : row.optJSONArray("badges");
            if (badges != null) for (int j = 0; j < badges.length(); j++) {
                JSONObject badge = badges.optJSONObject(j);
                JSONObject view = badge == null ? null : badge.optJSONObject("badgeViewModel");
                if (view != null && view.optString("badgeStyle").equals("BADGE_MEMBERS_ONLY")) video.put("isMembersOnly", true);
            }
            if (parts == null || parts.length() == 0) continue;
            textRows++;
            for (int j = 0; j < parts.length(); j++) {
                JSONObject part = parts.optJSONObject(j);
                String text = part == null ? "" : label(part.optJSONObject("text"));
                partTexts.add(text);
                if (textRows > 1) statsTexts.add(text);
            }
        }
        if (textRows < 2) statsTexts = partTexts;
        else video.put("author", String.join(" ", partTexts.subList(0, partTexts.size() - statsTexts.size())));
        // Without a full match, accept the time unit alone, as YouTube's wording can differ from Intl's
        for (boolean loose : new boolean[] { false, true }) {
            for (String text : loose ? statsTexts : partTexts) {
                long published = published(text, now, loose);
                if (published > 0) video.put("published", published);
            }
            if (video.optLong("published") > 0) break;
        }
        // The avatars of a video by several channels open a list of them, and the byline can link to its channel
        JSONArray channelIds = new JSONArray();
        collectChannelIds(metadata.opt("image"), channelIds);
        collectChannelIds(rows, channelIds);
        if (channelIds.length() > 0) video.put("channelIds", channelIds);
        collectBadges(lockup.opt("contentImage"), video);
        // The translated "Upcoming" badge replaces the duration, and nothing was published yet
        if (video.has("textBadge") && type.equals("LOCKUP_CONTENT_TYPE_VIDEO") && !relativeTimes.isEmpty() &&
            video.optLong("published") == 0 && video.optLong("lengthSeconds") == 0 && !video.optBoolean("liveNow")) {
            video.put("isUpcoming", true);
        }
        video.remove("textBadge");
        videos.put(video);
    }

    private static JSONObject child(JSONObject object, String first, String second) {
        JSONObject parent = object.optJSONObject(first);
        JSONObject result = parent == null ? null : parent.optJSONObject(second);
        return result == null ? new JSONObject() : result;
    }

    private static void collectChannelIds(Object node, JSONArray channelIds) throws Exception {
        if (node instanceof JSONArray array) {
            for (int i = 0; i < array.length(); i++) collectChannelIds(array.get(i), channelIds);
        } else if (node instanceof JSONObject object) {
            JSONObject endpoint = object.optJSONObject("browseEndpoint");
            if (endpoint != null) channelIds.put(endpoint.optString("browseId"));
            else for (Iterator<String> keys = object.keys(); keys.hasNext();) collectChannelIds(object.get(keys.next()), channelIds);
        }
    }

    private static void collectBadges(Object node, JSONObject video) throws Exception {
        if (node instanceof JSONArray) {
            JSONArray array = (JSONArray) node;
            for (int i = 0; i < array.length(); i++) collectBadges(array.get(i), video);
        } else if (node instanceof JSONObject) {
            JSONObject object = (JSONObject) node;
            JSONObject metadataBadge = object.optJSONObject("metadataBadgeRenderer");
            if (metadataBadge != null) {
                if (metadataBadge.optString("style").equals("BADGE_STYLE_TYPE_LIVE_NOW")) video.put("liveNow", true);
                // Also used for members-first videos.
                if (metadataBadge.optString("style").equals("BADGE_STYLE_TYPE_MEMBERS_ONLY")) video.put("isMembersOnly", true);
                return;
            }
            JSONObject status = object.optJSONObject("thumbnailOverlayTimeStatusRenderer");
            if (status != null) {
                long seconds = duration(label(status.optJSONObject("text")));
                if (seconds > 0) video.put("lengthSeconds", seconds);
                if (status.optString("style").equals("LIVE")) video.put("liveNow", true);
                if (status.optString("style").equals("UPCOMING")) video.put("isUpcoming", true);
                return;
            }
            JSONObject badge = object.optJSONObject("thumbnailBadgeViewModel");
            if (badge != null) {
                String text = badge.optString("text");
                long seconds = duration(text);
                if (seconds > 0) video.put("lengthSeconds", seconds);
                if (text.equalsIgnoreCase("upcoming")) video.put("isUpcoming", true);
                else if (seconds == 0 && !text.isEmpty()) video.put("textBadge", true);
                if (text.toLowerCase(java.util.Locale.ROOT).contains("premiere") || (!premiereBadge.isEmpty() && normalize(text).equals(premiereBadge))) {
                    video.put("premiere", true);
                }
                if (badge.optString("badgeStyle").equals("THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE") || badge.optString("iconName").equals("LIVE")) video.put("liveNow", true);
                return;
            }
            for (Iterator<String> keys = object.keys(); keys.hasNext();) collectBadges(object.get(keys.next()), video);
        }
    }

    private static void collect(Object node, JSONArray videos, long now) throws Exception {
        if (node instanceof JSONArray) {
            JSONArray array = (JSONArray) node;
            for (int i = 0; i < array.length(); i++) collect(array.get(i), videos, now);
        } else if (node instanceof JSONObject) {
            JSONObject object = (JSONObject) node;
            JSONObject lockup = object.optJSONObject("lockupViewModel");
            if (lockup != null) {
                collectLockup(lockup, videos, now);
                return;
            }
            // The channel Shorts tab lists only IDs and titles, without publication dates.
            JSONObject shortLockup = object.optJSONObject("shortsLockupViewModel");
            if (shortLockup != null) {
                JSONObject endpoint = child(shortLockup, "onTap", "innertubeCommand").optJSONObject("reelWatchEndpoint");
                String videoId = endpoint == null ? "" : endpoint.optString("videoId");
                if (videoId.isEmpty()) return;
                videos.put(new JSONObject()
                    .put("videoId", videoId)
                    .put("title", label(child(shortLockup, "overlayMetadata", "primaryText")))
                    .put("published", 0)
                    .put("lengthSeconds", 0));
                return;
            }
            JSONObject video = object.optJSONObject("videoRenderer");
            if (video == null) video = object.optJSONObject("gridVideoRenderer");
            if (video == null) video = object.optJSONObject("playlistVideoRenderer");
            if (video != null) {
                JSONObject parsed = new JSONObject()
                    .put("videoId", video.optString("videoId"))
                    .put("title", label(video.optJSONObject("title")))
                    .put("author", label(video.optJSONObject("shortBylineText")))
                    .put("published", published(label(video.optJSONObject("publishedTimeText")), now))
                    .put("lengthSeconds", duration(label(video.optJSONObject("lengthText"))))
                    .put("isUpcoming", video.optJSONObject("upcomingEventData") != null)
                    .put("liveNow", false);
                JSONArray channelIds = new JSONArray();
                collectChannelIds(video.opt("shortBylineText"), channelIds);
                if (channelIds.length() > 0) parsed.put("channelIds", channelIds);
                collectBadges(video.opt("badges"), parsed);
                collectBadges(video.opt("thumbnailOverlays"), parsed);
                parsed.remove("textBadge");
                videos.put(parsed);
                return;
            }
            for (Iterator<String> keys = object.keys(); keys.hasNext();) collect(object.get(keys.next()), videos, now);
        }
    }
}
