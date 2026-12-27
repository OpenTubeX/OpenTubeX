package org.opentubex.app;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.time.LocalDateTime;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class ThumbnailFileNameTest {
    @Test public void namesThumbnailsLikeTheApp() throws Exception {
        // The cases of tests/unit/thumbnail-saving.test.mjs
        JSONArray cases = new JSONArray(new String(Files.readAllBytes(
            Paths.get("../../tests/unit/fixtures/thumbnail-file-names.json")), StandardCharsets.UTF_8));
        TimeZone zone = TimeZone.getTimeZone("Europe/Berlin");
        for (int i = 0; i < cases.length(); i++) {
            JSONObject entry = cases.getJSONObject(i);
            long date = LocalDateTime.parse(entry.getString("date")).atZone(zone.toZoneId()).toInstant().toEpochMilli();
            try {
                String name = ThumbnailFileName.parse(entry.getString("pattern"), date, zone, entry.getString("videoId"),
                    entry.getString("title"), entry.getString("channelName"));
                assertEquals(entry.toString(), entry.optString("expected", null), name);
            } catch (ThumbnailFileName.InvalidPatternException error) {
                assertEquals(entry.toString(), entry.optString("error", null), error.getMessage());
            }
        }
    }

    @Test public void choosesTheExtensionAndDateLikeTheApp() {
        assertEquals("webp", ThumbnailFileName.extension("image/webp", "https://i.ytimg.com/vi/abcdefghijk/maxresdefault.jpg"));
        assertEquals("jpg", ThumbnailFileName.extension("image/x-unknown", "https://i.ytimg.com/vi/abcdefghijk/maxresdefault.jpg"));
        // A feed chooses the address, so it cannot name the file like a program.
        assertEquals("jpg", ThumbnailFileName.extension("image/x-icon", "https://feed.example.test/cover.exe"));
        assertEquals(1000, ThumbnailFileName.fileDate(1000, 2000));
        // A future or unknown date is the time of saving.
        assertEquals(2000, ThumbnailFileName.fileDate(3000, 2000));
        assertEquals(2000, ThumbnailFileName.fileDate(0, 2000));
    }
}
