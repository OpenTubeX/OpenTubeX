package org.opentubex.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.time.LocalTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class UploadNotificationsTest {
    @Rule public TemporaryFolder temporary = new TemporaryFolder();

    private static final long NOW = 1_800_000_000_000L;
    private static final long HOUR = 3_600_000L;

    private static JSONObject entry(String id, long published) throws Exception {
        return new JSONObject().put("id", id).put("title", "Title " + id).put("published", published);
    }

    private static List<String> ids(List<JSONObject> entries) {
        List<String> result = new ArrayList<>();
        for (JSONObject entry : entries) result.add(entry.optString("id"));
        return result;
    }

    @Test
    public void suppressesNotificationsDismissedOrWatchedOnAnyDevice() throws Exception {
        JSONObject suppressed = new JSONObject()
            .put("dismissed", new JSONArray()
                .put(new JSONObject().put("feedType", "live").put("id", "streamed"))
                .put(new JSONObject().put("feedType", "comment-reply").put("id", "video/reply"))
                .put(new JSONObject().put("feedType", "comment-like").put("id", "video/comment/1")))
            .put("watched", new JSONArray().put("watched"));

        // An ended stream is announced from the videos feed.
        assertTrue(UploadNotifications.isSuppressed(suppressed, "videos", "streamed"));
        assertTrue(UploadNotifications.isSuppressed(suppressed, "comment-reply", "video/reply"));
        assertFalse(UploadNotifications.isSuppressed(suppressed, "comment-heart", "video/reply"));
        // Reading a like milestone leaves the next one news.
        assertTrue(UploadNotifications.isSuppressed(suppressed, "comment-like", "video/comment/1"));
        assertFalse(UploadNotifications.isSuppressed(suppressed, "comment-like", "video/comment/10"));
        assertTrue(UploadNotifications.isSuppressed(suppressed, "shorts", "watched"));
        // Replies on a watched video are still news.
        assertFalse(UploadNotifications.isSuppressed(suppressed, "comment-reply", "watched/reply"));
        assertFalse(UploadNotifications.isSuppressed(suppressed, "videos", "new"));
    }

    @Test
    public void notifiesEntriesAheadOfTheNewestKnownEntryOnce() throws Exception {
        JSONObject state = new JSONObject();
        assertTrue(UploadNotifications.takeNewUploads(state, "UC1", "videos",
            Arrays.asList(entry("b", NOW - HOUR), entry("a", NOW - HOUR)), NOW).isEmpty());

        List<JSONObject> feed = Arrays.asList(entry("c", NOW - HOUR), entry("b", NOW - HOUR), entry("a", NOW - HOUR));
        assertEquals(Arrays.asList("c"), ids(UploadNotifications.takeNewUploads(state, "UC1", "videos", feed, NOW)));
        assertTrue(UploadNotifications.takeNewUploads(state, "UC1", "videos", feed, NOW).isEmpty());
    }

    @Test
    public void skipsUpcomingOldAndUnrelatedEntries() throws Exception {
        JSONObject state = new JSONObject();
        UploadNotifications.takeNewUploads(state, "UC1", "live", Arrays.asList(entry("a", NOW - HOUR)), NOW);

        assertTrue(UploadNotifications.takeNewUploads(state, "UC1", "live",
            Arrays.asList(entry("x", NOW - HOUR)), NOW).isEmpty());
        assertTrue(UploadNotifications.takeNewUploads(state, "UC1", "live",
            Arrays.asList(entry("old", NOW - 8 * 24 * HOUR), entry("a", NOW - HOUR)), NOW).isEmpty());
        assertTrue(UploadNotifications.takeNewUploads(state, "UC1", "live",
            Arrays.asList(entry("stream", 0).put("upcoming", true), entry("a", NOW - HOUR)), NOW).isEmpty());
        assertEquals(Arrays.asList("stream"), ids(UploadNotifications.takeNewUploads(state, "UC1", "live",
            Arrays.asList(entry("stream", 0).put("live", true), entry("a", NOW - HOUR)), NOW)));
    }

    @Test
    public void notifiesAScheduledVideoBelowANewerUploadOnce() throws Exception {
        JSONObject state = new JSONObject();
        JSONObject scheduled = entry("premiere", NOW + HOUR).put("upcoming", true);
        JSONObject premiere = entry("premiere", NOW).put("live", true);
        UploadNotifications.takeNewUploads(state, "UC1", "videos", Arrays.asList(entry("a", NOW - HOUR)), NOW);
        UploadNotifications.takeNewUploads(state, "UC1", "videos", Arrays.asList(entry("b", NOW), scheduled, entry("a", NOW - HOUR)), NOW);

        List<JSONObject> feed = Arrays.asList(entry("b", NOW), premiere, entry("a", NOW - HOUR));
        assertEquals(Arrays.asList("premiere"), ids(UploadNotifications.takeNewUploads(state, "UC1", "videos", feed, NOW)));
        assertTrue(UploadNotifications.takeNewUploads(state, "UC1", "videos", feed, NOW).isEmpty());

        // A newly watched feed can be the first to list it once it airs.
        state = new JSONObject();
        UploadNotifications.takeNewUploads(state, "UC1", "live", Arrays.asList(scheduled, entry("a", NOW - HOUR)), NOW);
        assertEquals(Arrays.asList("premiere"), ids(UploadNotifications.takeNewUploads(state, "UC1", "videos", feed, NOW)));
    }

    @Test
    public void readsVideosAndPostsFromSavedResponses() throws Exception {
        JSONObject invidiousVideos = new JSONObject().put("videos", new JSONArray()
            .put(new JSONObject().put("videoId", "jNQXAC9IVRw").put("title", "Video").put("published", 1000).put("liveNow", true)));
        JSONObject video = UploadNotifications.entries("videos", invidiousVideos, NOW).getJSONObject(0);
        assertEquals("jNQXAC9IVRw", video.getString("id"));
        assertEquals(1_000_000L, video.getLong("published"));
        assertTrue(video.getBoolean("live"));

        JSONObject invidiousPosts = new JSONObject().put("comments", new JSONArray()
            .put(new JSONObject().put("commentId", "post1").put("content", "Hello").put("published", 2000)));
        JSONObject post = UploadNotifications.entries("posts", invidiousPosts, NOW).getJSONObject(0);
        assertEquals("post1", post.getString("id"));
        assertEquals("Hello", post.getString("title"));
        assertEquals(2_000_000L, post.getLong("published"));

        JSONObject htmlPosts = new JSONObject().put("comments", new JSONArray()
            .put(new JSONObject().put("commentId", "post3").put("contentHtml", "Line<br>two <b>bold</b> &amp;&#39;&#x27;&nbsp;&#99999999999;").put("publishedText", "3 hours ago")));
        post = UploadNotifications.entries("posts", htmlPosts, NOW).getJSONObject(0);
        assertEquals("Line\ntwo bold &''\u00A0&#99999999999;", post.getString("title"));
        assertEquals((NOW / 1000 - 3 * 3600) * 1000, post.getLong("published"));

        JSONObject localPosts = new JSONObject().put("backgroundFormat", "local").put("data", new JSONObject()
            .put("contents", new JSONArray().put(new JSONObject().put("backstagePostThreadRenderer", new JSONObject()
                .put("post", new JSONObject().put("backstagePostRenderer", new JSONObject()
                    .put("postId", "post2")
                    .put("contentText", new JSONObject().put("runs", new JSONArray()
                        .put(new JSONObject().put("text", "Hi ")).put(new JSONObject().put("text", "there"))))
                    .put("publishedTimeText", new JSONObject().put("runs", new JSONArray()
                        .put(new JSONObject().put("text", "2 hours ago"))))))))));
        post = UploadNotifications.entries("posts", localPosts, NOW).getJSONObject(0);
        assertEquals("post2", post.getString("id"));
        assertEquals("Hi there", post.getString("title"));
        assertEquals((NOW / 1000 - 7200) * 1000, post.getLong("published"));
    }

    @Test
    public void readsSharedPostsInsteadOfTheirOriginalPosts() throws Exception {
        JSONObject original = new JSONObject().put("backstagePostRenderer", new JSONObject()
            .put("postId", "original")
            .put("contentText", new JSONObject().put("runs", new JSONArray().put(new JSONObject().put("text", "Original"))))
            .put("publishedTimeText", new JSONObject().put("runs", new JSONArray().put(new JSONObject().put("text", "2 days ago")))));
        JSONObject payload = new JSONObject().put("backgroundFormat", "local").put("data", new JSONObject()
            .put("contents", new JSONArray().put(new JSONObject().put("backstagePostThreadRenderer", new JSONObject()
                .put("post", new JSONObject().put("sharedPostRenderer", new JSONObject()
                    .put("postId", "shared")
                    .put("content", new JSONObject().put("runs", new JSONArray().put(new JSONObject().put("text", "Look at this"))))
                    .put("publishedTimeText", new JSONObject().put("runs", new JSONArray()
                        .put(new JSONObject().put("text", "shared 1 hour ago"))))
                    .put("originalPost", original)))))));

        JSONArray entries = UploadNotifications.entries("posts", payload, NOW);
        assertEquals(1, entries.length());
        assertEquals("shared", entries.getJSONObject(0).getString("id"));
        assertEquals("Look at this", entries.getJSONObject(0).getString("title"));
        assertEquals((NOW / 1000 - 3600) * 1000, entries.getJSONObject(0).getLong("published"));
    }

    @Test
    public void readsShortsFromTheLocalShortsTab() throws Exception {
        JSONObject shortLockup = new JSONObject().put("shortsLockupViewModel", new JSONObject()
            .put("entityId", "shorts-shelf-item-short1")
            .put("onTap", new JSONObject().put("innertubeCommand", new JSONObject()
                .put("reelWatchEndpoint", new JSONObject().put("videoId", "short1"))))
            .put("overlayMetadata", new JSONObject()
                .put("primaryText", new JSONObject().put("content", "A short"))
                .put("secondaryText", new JSONObject().put("content", "15K views"))));
        JSONObject payload = new JSONObject().put("backgroundFormat", "local").put("data", new JSONObject()
            .put("contents", new JSONArray().put(new JSONObject().put("richItemRenderer",
                new JSONObject().put("content", shortLockup)))));

        JSONArray entries = UploadNotifications.entries("shorts", payload, NOW);
        assertEquals(1, entries.length());
        assertEquals("short1", entries.getJSONObject(0).getString("id"));
        assertEquals("A short", entries.getJSONObject(0).getString("title"));
    }

    @Test
    public void marksMembersOnlyVideosFromLocalResponses() throws Exception {
        JSONObject renderer = new JSONObject().put("videoRenderer", new JSONObject()
            .put("videoId", "members1")
            .put("title", new JSONObject().put("simpleText", "Members"))
            .put("badges", new JSONArray().put(new JSONObject().put("metadataBadgeRenderer",
                new JSONObject().put("style", "BADGE_STYLE_TYPE_MEMBERS_ONLY")))));
        JSONObject lockup = new JSONObject().put("lockupViewModel", new JSONObject()
            .put("contentType", "LOCKUP_CONTENT_TYPE_VIDEO")
            .put("contentId", "members2")
            .put("metadata", new JSONObject().put("lockupMetadataViewModel", new JSONObject()
                .put("metadata", new JSONObject().put("contentMetadataViewModel", new JSONObject()
                    .put("metadataRows", new JSONArray().put(new JSONObject().put("badges", new JSONArray()
                        .put(new JSONObject().put("badgeViewModel", new JSONObject().put("badgeStyle", "BADGE_MEMBERS_ONLY")))))))))));
        JSONObject publicVideo = new JSONObject().put("videoRenderer", new JSONObject().put("videoId", "public"));
        JSONObject payload = new JSONObject().put("backgroundFormat", "local").put("data", new JSONObject()
            .put("contents", new JSONArray().put(renderer).put(lockup).put(publicVideo)));

        JSONArray entries = UploadNotifications.entries("videos", payload, NOW);
        assertTrue(entries.getJSONObject(0).getBoolean("membersOnly"));
        assertTrue(entries.getJSONObject(1).getBoolean("membersOnly"));
        assertEquals(false, entries.getJSONObject(2).getBoolean("membersOnly"));
    }

    @Test
    public void forgetsBaselinesOfFeedsWithNotificationsOff() throws Exception {
        JSONObject state = new JSONObject();
        UploadNotifications.takeNewUploads(state, "UC1", "videos", Arrays.asList(entry("a", NOW - HOUR)), NOW);
        UploadNotifications.takeNewUploads(state, "UC1", "posts", Arrays.asList(entry("p", NOW - HOUR)), NOW);
        UploadNotifications.takeNewUploads(state, "UC2", "videos", Arrays.asList(entry("x", NOW - HOUR)), NOW);
        JSONObject configuration = new JSONObject().put("enabled", true).put("channels", new JSONObject()
            .put("UC1", new JSONObject().put("feedTypes", new JSONArray().put("videos"))));

        state.getJSONObject("known").put("malformed", new JSONArray().put("z"));
        assertTrue(UploadNotifications.forgetUnconfiguredFeeds(state, configuration));
        assertEquals(Arrays.asList("UC1:videos"), Arrays.asList(state.getJSONObject("known").names().getString(0)));
        assertEquals(1, state.getJSONObject("known").length());
        assertEquals(false, UploadNotifications.forgetUnconfiguredFeeds(state, configuration));
        assertTrue(UploadNotifications.takeNewUploads(state, "UC2", "videos",
            Arrays.asList(entry("y", NOW - HOUR), entry("x", NOW - HOUR)), NOW).isEmpty());
    }

    @Test
    public void notifiesWithheldMembersFirstUploadsOnceTheyArePublic() throws Exception {
        JSONObject state = new JSONObject();
        UploadNotifications.takeVisibleUploads(state, "UC1", "videos", Arrays.asList(entry("a", NOW)), false, NOW);
        assertTrue(UploadNotifications.takeVisibleUploads(state, "UC1", "videos",
            Arrays.asList(entry("m", NOW).put("membersOnly", true), entry("a", NOW)), false, NOW).isEmpty());
        assertEquals(Arrays.asList("m"), ids(UploadNotifications.takeVisibleUploads(state, "UC1", "videos",
            Arrays.asList(entry("m", NOW), entry("a", NOW)), false, NOW + 8 * 24 * HOUR)));
        assertTrue(UploadNotifications.takeVisibleUploads(state, "UC1", "videos",
            Arrays.asList(entry("m", NOW), entry("a", NOW)), false, NOW).isEmpty());
    }

    @Test
    public void forgetsWithheldUploadsOfFeedsWithNotificationsOff() throws Exception {
        JSONObject state = new JSONObject();
        UploadNotifications.takeVisibleUploads(state, "UC1", "videos", Arrays.asList(entry("a", NOW)), false, NOW);
        UploadNotifications.takeVisibleUploads(state, "UC1", "videos",
            Arrays.asList(entry("m", NOW).put("membersOnly", true), entry("a", NOW)), false, NOW);
        assertTrue(UploadNotifications.forgetUnconfiguredFeeds(state, new JSONObject().put("channels", new JSONObject())));
        assertTrue(UploadNotifications.takeVisibleUploads(state, "UC1", "videos",
            Arrays.asList(entry("m", NOW), entry("a", NOW)), false, NOW).isEmpty());
    }

    @Test
    public void releasesWithheldUploadsSeenInAnotherFeedOfTheChannel() throws Exception {
        JSONObject state = new JSONObject();
        UploadNotifications.takeVisibleUploads(state, "UC1", "videos", Arrays.asList(entry("a", NOW)), false, NOW);
        UploadNotifications.takeVisibleUploads(state, "UC1", "live", Arrays.asList(entry("b", NOW)), false, NOW);
        UploadNotifications.takeVisibleUploads(state, "UC1", "videos",
            Arrays.asList(entry("m", NOW).put("membersOnly", true), entry("a", NOW)), false, NOW);
        assertEquals(Arrays.asList("m"), ids(UploadNotifications.takeVisibleUploads(state, "UC1", "live",
            Arrays.asList(entry("m", NOW), entry("b", NOW)), false, NOW)));
    }

    @Test
    public void forgetsWithheldUploadsOnceMembersOnlyContentIsShown() throws Exception {
        JSONObject state = new JSONObject();
        UploadNotifications.takeVisibleUploads(state, "UC1", "videos", Arrays.asList(entry("a", NOW)), false, NOW);
        UploadNotifications.takeVisibleUploads(state, "UC1", "videos",
            Arrays.asList(entry("m", NOW).put("membersOnly", true), entry("a", NOW)), false, NOW);
        assertTrue(UploadNotifications.takeVisibleUploads(state, "UC1", "videos",
            Arrays.asList(entry("m", NOW).put("membersOnly", true), entry("a", NOW)), true, NOW).isEmpty());
        assertTrue(UploadNotifications.takeVisibleUploads(state, "UC1", "videos",
            Arrays.asList(entry("m", NOW), entry("a", NOW)), false, NOW).isEmpty());
    }

    @Test
    public void skipsEntriesAnotherFeedOfTheChannelAlreadyRecorded() throws Exception {
        JSONObject state = new JSONObject();
        UploadNotifications.takeNewUploads(state, "UC1", "videos", Arrays.asList(entry("s", NOW), entry("a", NOW)), NOW);
        UploadNotifications.takeNewUploads(state, "UC1", "shorts", new ArrayList<>(), NOW);
        UploadNotifications.takeNewUploads(state, "UC2", "shorts", new ArrayList<>(), NOW);
        assertTrue(UploadNotifications.takeNewUploads(state, "UC1", "shorts", Arrays.asList(entry("s", NOW)), NOW).isEmpty());
        assertEquals(Arrays.asList("s"), ids(UploadNotifications.takeNewUploads(state, "UC2", "shorts", Arrays.asList(entry("s", NOW)), NOW)));
    }

    @Test
    public void feedItemsLinkingToAnUploadKeepTheUploadsNotification() {
        // Uploads use the hash of their link, which Uri.encode builds on a device only
        String link = "https://www.youtube.com/watch?v=abc";
        assertTrue(UploadNotifications.notificationId(UploadNotifications.FEED_ITEM_FEED_TYPE, link) != link.hashCode());
    }

    @Test
    public void broadcastsOfAChannelKeepTheirOwnNotifications() {
        for (String platform : Arrays.asList("twitch", "kick")) {
            assertTrue(UploadNotifications.notificationId(platform, "streamer/1") != UploadNotifications.notificationId(platform, "streamer/2"));
        }
        assertTrue(UploadNotifications.notificationId("twitch", "streamer/1") != UploadNotifications.notificationId("kick", "streamer/1"));
    }

    @Test
    public void onlyVideosAndFeedItemsHaveButtons() {
        List<String> all = List.of(ShareActions.PLAYLIST, ShareActions.QUEUE, ShareActions.WATCHED);
        for (String feedType : List.of("videos", "shorts", "live", "rss")) assertEquals(all, UploadNotifications.actions(feedType, false));
        // A stream counts as watched only once it ended.
        assertEquals(List.of(ShareActions.PLAYLIST, ShareActions.QUEUE), UploadNotifications.actions("live", true));
        for (String feedType : List.of("posts", "twitch", "kick", "comment-reply", "comment-heart", "comment-like")) {
            assertEquals(feedType, List.of(), UploadNotifications.actions(feedType, false));
        }
    }

    @Test(timeout = 2000)
    public void stripsTagsInLinearTimeAndKeepsUnclosedText() {
        assertEquals("a b<c", UploadNotifications.htmlToText("<p>a</p> <<i>b</i><c"));
        String unclosed = "<".repeat(400_000);
        assertEquals(unclosed, UploadNotifications.htmlToText(unclosed));
    }

    @Test
    public void quietHoursCanCrossMidnight() throws Exception {
        JSONObject overnight = new JSONObject().put("start", 22 * 60).put("end", 6 * 60);
        assertTrue(UploadNotifications.isWithinQuietHours(overnight, LocalTime.of(23, 30)));
        assertTrue(UploadNotifications.isWithinQuietHours(overnight, LocalTime.of(5, 59)));
        assertFalse(UploadNotifications.isWithinQuietHours(overnight, LocalTime.of(6, 0)));
        assertFalse(UploadNotifications.isWithinQuietHours(overnight, LocalTime.of(12, 0)));
        assertFalse(UploadNotifications.isWithinQuietHours(null, LocalTime.of(23, 30)));
        JSONObject empty = new JSONObject().put("start", 60).put("end", 60);
        assertFalse(UploadNotifications.isWithinQuietHours(empty, LocalTime.of(1, 0)));
    }

    @Test
    public void queuesShownNotificationsUntilTakenKeepingTheNewest() throws Exception {
        java.io.File file = new java.io.File(temporary.getRoot(), "shown.json");
        assertEquals(0, UploadNotifications.takeShown(file).length());

        JSONArray first = new JSONArray();
        for (int i = 0; i < 60; i++) first.put(new JSONObject().put("id", "a" + i));
        UploadNotifications.recordShown(file, first);
        JSONArray second = new JSONArray();
        for (int i = 0; i < 60; i++) second.put(new JSONObject().put("id", "b" + i));
        UploadNotifications.recordShown(file, second);

        JSONArray taken = UploadNotifications.takeShown(file);
        assertEquals(100, taken.length());
        assertEquals("a20", taken.getJSONObject(0).getString("id"));
        assertEquals("b59", taken.getJSONObject(99).getString("id"));
        assertEquals(0, UploadNotifications.takeShown(file).length());
    }
}
