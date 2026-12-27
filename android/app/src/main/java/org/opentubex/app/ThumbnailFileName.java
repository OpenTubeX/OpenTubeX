package org.opentubex.app;

import java.nio.charset.StandardCharsets;
import java.util.Calendar;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Names saved thumbnails like the app does. Keep in sync with
 * src/renderer/helpers/thumbnailFileName.js; both are tested against
 * tests/unit/fixtures/thumbnail-file-names.json.
 */
final class ThumbnailFileName {
    static final String DEFAULT_PATTERN = "%c - %v [%i]";
    private static final Pattern KEYWORD = Pattern.compile("%[YMDHNSicv]");
    private static final Pattern FORBIDDEN = Pattern.compile("[<>:\"/\\\\|?*]");
    private static final Map<Character, String> FULL_WIDTH = Map.of(
        '<', "＜", '>', "＞", ':', "：", '"', "＂", '/', "／", '\\', "＼", '|', "｜", '?', "？", '*', "＊"
    );
    // The characters JavaScript's String.prototype.trim removes
    private static final String WHITESPACE = "[\\s\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]";
    private static final int MAX_STEM_BYTES = 200;
    // Windows reserves these device names, also before an extension, such as CON.jpg
    private static final Pattern WINDOWS_RESERVED_NAME =
        Pattern.compile("^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?= *(?:\\.|$))", Pattern.CASE_INSENSITIVE);

    private ThumbnailFileName() {}

    /** Thrown for a pattern that cannot name a file, which the settings explain. */
    static final class InvalidPatternException extends Exception {
        InvalidPatternException(String message) {
            super(message);
        }
    }

    /**
     * Builds a thumbnail's file name, without its extension, from a pattern.
     * @param date in milliseconds, shown in the device's time zone
     */
    static String parse(String pattern, long date, TimeZone zone, String videoId, String title, String channelName)
        throws InvalidPatternException {
        Calendar calendar = Calendar.getInstance(zone, Locale.ROOT);
        calendar.setTimeInMillis(date);
        StringBuilder result = new StringBuilder();
        Matcher matcher = KEYWORD.matcher(pattern);
        int literalStart = 0;
        while (true) {
            boolean found = matcher.find();
            String literal = pattern.substring(literalStart, found ? matcher.start() : pattern.length());
            if (FORBIDDEN.matcher(literal).find()) throw new InvalidPatternException("Forbidden Characters");
            result.append(literal);
            if (!found) break;
            switch (matcher.group().charAt(1)) {
                case 'Y': result.append(calendar.get(Calendar.YEAR)); break;
                case 'M': result.append(pad(calendar.get(Calendar.MONTH) + 1)); break;
                case 'D': result.append(pad(calendar.get(Calendar.DAY_OF_MONTH))); break;
                case 'H': result.append(pad(calendar.get(Calendar.HOUR_OF_DAY))); break;
                case 'N': result.append(pad(calendar.get(Calendar.MINUTE))); break;
                case 'S': result.append(pad(calendar.get(Calendar.SECOND))); break;
                case 'i': result.append(videoId); break;
                case 'c': result.append(sanitize(channelName)); break;
                default: result.append(sanitize(title)); break;
            }
            literalStart = matcher.end();
        }
        // Windows drops trailing dots and spaces
        String fileName = truncate(result.toString(), MAX_STEM_BYTES).replaceAll("[. ]+$", "");
        // Checked on the final name, and with room for the underscore
        if (WINDOWS_RESERVED_NAME.matcher(fileName).find()) {
            fileName = WINDOWS_RESERVED_NAME.matcher(truncate(fileName, MAX_STEM_BYTES - 1).replaceAll("[. ]+$", "")).replaceFirst("$1_");
        }
        if (fileName.isEmpty()) throw new InvalidPatternException("Empty File Name");
        return fileName;
    }

    /** The upload date when it is known, otherwise the time it was saved. */
    static long fileDate(long published, long now) {
        return published > 0 && published <= now ? published : now;
    }

    static String extension(String mimeType, String url) {
        switch (mimeType) {
            case "image/jpeg": return "jpg";
            case "image/webp": return "webp";
            case "image/png": return "png";
            case "image/apng": return "apng";
            case "image/avif": return "avif";
            case "image/gif": return "gif";
            default:
                String path;
                try {
                    path = java.net.URI.create(url).getPath();
                } catch (IllegalArgumentException invalid) {
                    path = null;
                }
                Matcher matcher = Pattern.compile("\\.(avif|bmp|gif|ico|jpe?g|png|webp)$", Pattern.CASE_INSENSITIVE).matcher(path == null ? "" : path);
                return matcher.find() ? matcher.group(1).toLowerCase(Locale.ROOT) : "jpg";
        }
    }

    /** The sizes of a video's thumbnail to try in order, largest first. */
    static String[] urls(String baseUrl, String videoId) {
        String[] names = { "maxresdefault", "sddefault", "hqdefault", "mqdefault" };
        String[] urls = new String[names.length];
        for (int i = 0; i < names.length; i++) urls[i] = baseUrl + "/vi/" + videoId + "/" + names[i] + ".jpg";
        return urls;
    }

    private static String pad(int number) {
        return number < 10 ? "0" + number : Integer.toString(number);
    }

    private static String sanitize(String value) {
        if (value == null) return "";
        StringBuilder result = new StringBuilder(value.length());
        for (int i = 0; i < value.length(); i++) {
            char character = value.charAt(i);
            if (character <= 0x1f || character == 0x7f) continue;
            String replacement = FULL_WIDTH.get(character);
            if (replacement != null) result.append(replacement);
            else result.append(character);
        }
        return result.toString().replaceAll("^" + WHITESPACE + "+|" + WHITESPACE + "+$", "");
    }

    /** File systems allow 255 bytes per name; this leaves room for a duplicate suffix and the extension. */
    private static String truncate(String stem, int limit) {
        if (stem.getBytes(StandardCharsets.UTF_8).length <= limit) return stem;
        StringBuilder truncated = new StringBuilder();
        int bytes = 0;
        for (int offset = 0; offset < stem.length();) {
            int codePoint = stem.codePointAt(offset);
            String character = new String(Character.toChars(codePoint));
            int length = character.getBytes(StandardCharsets.UTF_8).length;
            if (bytes + length > limit) break;
            truncated.append(character);
            bytes += length;
            offset += Character.charCount(codePoint);
        }
        return truncated.toString();
    }
}
