package org.opentubex.app;

import static java.util.Arrays.asList;

import org.json.JSONArray;
import java.util.ArrayList;
import java.util.List;

/** The native bridge never accepts executable overrides or paths outside its staging directory. */
final class YtDlpArguments {
    // The renderer builds the arguments with src/ytDlpArguments.js, which rejects these
    // options in custom arguments. Check them again here, as a compromised WebView could
    // skip that. tests/unit/yt-dlp-arguments.test.mjs keeps these lists in sync with it.
    private static final List<String> DENIED_CUSTOM_ARGS = asList(
        "--alias", "--avconv-location", "--batch-file", "--cache-dir", "--compat-options", "--config-location",
        "--config-locations", "--cookies", "--download-archive", "--downloader", "--downloader-args",
        "--enable-file-urls", "--exec",
        "--exec-before-download", "--external-downloader", "--external-downloader-args", "--ffmpeg-location",
        "--js-runtimes", "--load-info-json", "--load-pages", "--metadata-from-title", "--netrc-cmd", "--output",
        "--output-na-placeholder", "--parse-metadata", "--paths", "--plugin-dirs", "--postprocessor-args", "--ppa",
        "--print-to-file", "--remote-components", "--replace-in-metadata", "--trim-file-names", "--trim-filenames",
        "--update", "--update-to", "--use-postprocessor", "--write-pages"
    );
    private static final List<String> ALLOWED_PREFIXES = asList("--netrc", "--print");
    private static final String DENIED_SHORT_ARGS = "UaPo";
    private static final String SHORT_ARGS_WITH_VALUES = "2INOPRSafoprtu";
    // Options whose next argument is a value, which yt-dlp never reads as an option.
    // Every other argument is checked, as an unknown option may not take one.
    private static final List<String> VALUES = asList(
        "--format", "-f", "--format-sort", "-S", "--merge-output-format", "--remux-video", "--recode-video",
        "--audio-format", "--audio-quality", "--sponsorblock-remove", "--sponsorblock-mark", "--sub-langs",
        "--sub-format", "--convert-subs", "--extractor-args", "--match-filter", "--min-filesize", "--max-filesize",
        "--dateafter", "--datebefore", "--match-title", "--reject-title", "--download-sections", "--print",
        "--playlist-end", "--playlist-start", "--playlist-items", "--socket-timeout", "--retries",
        "--fragment-retries", "--concurrent-fragments", "--limit-rate", "--sleep-interval",
        "--max-sleep-interval", "--sleep-requests", "--geo-bypass-country", "--user-agent",
        "--progress-template", "--referer", "--add-headers", "--proxy"
    );
    // Other metadata actions can set any field, including ones that name output files.
    // This one numbers local playlist files, like LOCAL_PLAYLIST_INDEX_METADATA in src/ytDlpArguments.js.
    static final String LOCAL_PLAYLIST_INDEX_METADATA = "original_url:[?&]index=(?P<opentubex_playlist_index>[0-9]+)(?:&|$)";
    // Other compatibility options can turn off yt-dlp's file extension safety checks. This one
    // deletes embedded subtitle files, like EMBEDDED_SUBTITLES_COMPAT_OPTION in src/ytDlpArguments.js.
    static final String EMBEDDED_SUBTITLES_COMPAT_OPTION = "no-keep-subs";

    static List<String> validate(JSONArray input) {
        if (input == null || input.length() > 2000) throw new IllegalArgumentException("invalid-arguments");
        List<String> result = new ArrayList<>();
        for (int i = 0; i < input.length(); i++) {
            String arg = argument(input, i);
            String option = arg.split("=", 2)[0];
            boolean generated = option.equals("--output") || option.equals("--parse-metadata") || option.equals("--compat-options");
            if (!generated && isDenied(arg)) throw new IllegalArgumentException("unsupported-custom-argument");
            if (!generated && !VALUES.contains(option)) {
                result.add(arg);
                continue;
            }
            String value = arg.contains("=") ? arg.substring(arg.indexOf('=') + 1) : argument(input, ++i);
            if (value.isEmpty()) throw new IllegalArgumentException("invalid-arguments");
            if (option.equals("--output") && (value.startsWith("/") || value.startsWith("~") ||
                value.contains("\\") || value.contains("..") || value.contains(":"))) {
                throw new IllegalArgumentException("invalid-output-template");
            }
            if (option.equals("--parse-metadata") && !value.equals(LOCAL_PLAYLIST_INDEX_METADATA)) {
                throw new IllegalArgumentException("unsupported-custom-argument");
            }
            if (option.equals("--compat-options") && !value.equals(EMBEDDED_SUBTITLES_COMPAT_OPTION)) {
                throw new IllegalArgumentException("unsupported-custom-argument");
            }
            result.add(option);
            result.add(value);
        }
        return result;
    }

    private static String argument(JSONArray input, int index) {
        if (!(input.opt(index) instanceof String)) throw new IllegalArgumentException("invalid-arguments");
        String arg = (String) input.opt(index);
        if (arg.length() > 32768 || arg.indexOf('\0') >= 0) throw new IllegalArgumentException("invalid-arguments");
        return arg;
    }

    /**
     * Like isDeniedCustomArgument in src/ytDlpArguments.js: yt-dlp accepts unambiguous prefixes
     * of long options, so `--exec-befor` runs `--exec-before-download`, and combined short
     * options, so `-xo` is `-x -o`. Everything after `--` is a URL.
     */
    static boolean isDenied(String arg) {
        if (arg.equals("--")) return true;
        if (arg.length() > 1 && arg.charAt(0) == '-' && arg.charAt(1) != '-') {
            for (char option : arg.substring(1).toCharArray()) {
                if (DENIED_SHORT_ARGS.indexOf(option) >= 0) return true;
                if (SHORT_ARGS_WITH_VALUES.indexOf(option) >= 0) return false;
            }
            return false;
        }
        String option = arg.split("=", 2)[0];
        if (!option.startsWith("--") || option.length() <= 2 || ALLOWED_PREFIXES.contains(option)) return false;
        for (String denied : DENIED_CUSTOM_ARGS) if (denied.startsWith(option)) return true;
        return false;
    }
}
