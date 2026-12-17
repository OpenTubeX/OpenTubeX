package org.opentubex.app;

import org.json.JSONArray;
import org.junit.Test;
import java.util.List;
import static org.junit.Assert.*;

public class YtDlpArgumentsTest {
    @Test public void acceptsPlaybackProjectionAndRelativePlaylistTemplates() {
        List<String> args = List.of("--print", "{\"title\":%(title)j}", "--output", "Music/%(title).200B.%(ext)s", "--extract-audio", "--audio-format", "opus");
        assertEquals(args, YtDlpArguments.validate(new JSONArray(args)));
    }

    @Test public void rejectsExecutableOverridesIncludingAbbreviations() {
        for (String option : List.of("--exec", "--exe", "--config-location", "--config-locations=/tmp/a", "--plugin-dirs", "--js-runtimes", "--ffmpeg-location", "-P/tmp", "-o/tmp/file", "--cookies", "--print-to-file", "--", "--enable-file-urls", "--postprocessor-args", "--out=../escape", "-xo", "--trim-filenames")) {
            assertThrows(option, IllegalArgumentException.class, () -> YtDlpArguments.validate(new JSONArray().put(option)));
        }
    }

    @Test public void confinesOutputToDownloadStagingDirectory() {
        for (String path : List.of("/tmp/escaped", "../escaped", "playlist/../../escaped", "C:\\escaped", "home:/tmp/file", "~/escaped")) {
            assertThrows(path, IllegalArgumentException.class, () -> YtDlpArguments.validate(new JSONArray().put("--output").put(path)));
        }
    }

    @Test public void acceptsOnlyTheLocalPlaylistIndexMetadataAction() {
        List<String> args = List.of("--parse-metadata", YtDlpArguments.LOCAL_PLAYLIST_INDEX_METADATA);
        assertEquals(args, YtDlpArguments.validate(new JSONArray(args)));
        // Other actions can set the fields that name output files.
        assertThrows(IllegalArgumentException.class, () -> YtDlpArguments.validate(new JSONArray().put("--parse-metadata").put("title:(?P<filepath>.+)")));
        assertThrows(IllegalArgumentException.class, () -> YtDlpArguments.validate(new JSONArray().put("--parse-metadata=title:(?P<ext>.+)")));
    }

    @Test public void acceptsOnlyTheEmbeddedSubtitlesCompatibilityOption() {
        List<String> args = List.of("--compat-options", YtDlpArguments.EMBEDDED_SUBTITLES_COMPAT_OPTION);
        assertEquals(args, YtDlpArguments.validate(new JSONArray(args)));
        // Other compatibility options can turn off yt-dlp's file extension safety checks.
        assertThrows(IllegalArgumentException.class, () -> YtDlpArguments.validate(new JSONArray().put("--compat-options").put("allow-unsafe-ext")));
        assertThrows(IllegalArgumentException.class, () -> YtDlpArguments.validate(new JSONArray().put("--compat-options=no-keep-subs,allow-unsafe-ext")));
        assertThrows(IllegalArgumentException.class, () -> YtDlpArguments.validate(new JSONArray().put("--compat-opt").put("no-keep-subs")));
    }

    @Test public void treatsValuesAsValuesAndRejectsMalformedOptions() {
        assertEquals(List.of("--match-title", "--example"), YtDlpArguments.validate(new JSONArray().put("--match-title=--example")));
        assertThrows(IllegalArgumentException.class, () -> YtDlpArguments.validate(new JSONArray().put("--format").put(23)));
    }

    @Test public void acceptsOptionsTheDesktopAlsoAccepts() {
        List<String> args = List.of("--remux-video", "mkv", "--sleep-requests", "5", "--sleep-subtitles", "10", "--ignore-errors", "https://www.youtube.com/watch?v=abcdefghijk");
        assertEquals(args, YtDlpArguments.validate(new JSONArray(args)));
    }

    @Test public void checksArgumentsAfterOptionsItCannotParse() {
        // An unknown option may be a flag, so yt-dlp would read the next argument as an option.
        assertThrows(IllegalArgumentException.class, () -> YtDlpArguments.validate(new JSONArray().put("--sleep-subtitles").put("--exec").put("id")));
        // A known option always takes the next argument as its value.
        assertEquals(List.of("--sub-langs", "-live_chat"), YtDlpArguments.validate(new JSONArray().put("--sub-langs").put("-live_chat")));
    }
}
