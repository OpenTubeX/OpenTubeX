package org.opentubex.app

import android.app.Notification
import android.app.NotificationManager
import android.graphics.Point
import android.graphics.Rect
import android.media.session.MediaController
import android.media.session.MediaSession
import android.net.Uri
import android.provider.DocumentsContract
import android.webkit.MimeTypeMap
import androidx.core.os.BundleCompat
import androidx.documentfile.provider.DocumentFile
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.engine.PlayerState
import org.opentubex.app.player.stage.PlayerStage

/** Videos that play without the internet, as they are downloaded, and what the real player does with them. */
internal class TestPlayer(private val app: NativeApp) {
    private val downloads = ArrayList<JsonObject>()

    /**
     * Puts a finished download in place, which is a video of its own with an ID of 11 characters. Only before the first
     * [NativeApp.launch], as the app reads its downloads once. Its page plays it from the file: `app.open(route)`.
     *
     * @param asset a file of e2e/fixtures/media. demo.webm shows and plays something for 30 seconds
     * @return the route of its page
     */
    fun addDownload(videoId: String = "localvideo1", title: String = "Local test video", asset: String = "demo.webm", seconds: Int = 30): String {
        waitUntil("The core of the last test ends, as the app has read its downloads by now") { !isCoreRunning }
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        // In a folder that the user picked, as the app only finds documents.
        val folder = DocumentsContract.buildTreeDocumentUri("${instrumentation.context.packageName}.documents", "root")
        YtDlpDownloadsTest.grant(context, folder)
        val extension = asset.substringAfterLast('.')
        val type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension)!!
        val file = DocumentFile.fromTreeUri(context, folder)!!.createFile(type, "$videoId.$extension")!!.uri.toString()
        instrumentation.context.assets.open(asset).use { input -> context.contentResolver.openOutputStream(Uri.parse(file))!!.use(input::copyTo) }
        val id = downloads.size + 1
        downloads += buildJsonObject {
            put("id", id)
            put("status", "completed")
            put("mode", type.substringBefore('/'))
            put("videoId", videoId)
            put("title", title)
            put("author", "Sample channel")
            put("authorId", "UC0000000000000000000000")
            putJsonArray("destinations") { add(file) }
            putJsonArray("files") {
                addJsonObject {
                    put("videoId", videoId)
                    put("title", title)
                    put("author", "Sample channel")
                    put("authorId", "UC0000000000000000000000")
                    put("path", file)
                    put("extension", extension)
                    put("duration", seconds)
                }
            }
        }
        // Where YtDlpDownloads keeps them.
        File(context.noBackupFilesDir, "yt-dlp-downloads.json").writeText(buildJsonObject {
            put("counter", id)
            putJsonArray("records") { downloads.forEach(::add) }
        }.toString())
        return "/watch/$videoId?downloadId=$id"
    }

    val state: PlayerState get() = onMain { WatchSessions.player.state.value }
    /** In seconds. */
    val position: Double get() = onMain { WatchSessions.player.position }
    /** Where the video is, such as on its page or in the mini player. */
    val place: PlayerStage.Place get() = onMain { PlayerStage.place }

    /** Waits until the video plays and its picture moves on. */
    fun awaitPlaying() {
        waitUntil("The video plays") {
            val state = WatchSessions.player.state.value
            state.error?.let { throw AssertionError("The player failed: $it") }
            state.isPlaying && state.hasFirstFrame
        }
        awaitProgress()
    }

    /** Waits until the video has gone on by a moment from where it is now. */
    fun awaitProgress(seconds: Double = 0.5) {
        val start = position
        waitUntil("The video goes on from $start") { WatchSessions.player.position >= start + seconds }
    }

    /** Goes to a place and waits until its picture shows. */
    fun seekTo(seconds: Double) {
        onMain { WatchSessions.player.seekTo(seconds) }
        waitUntil("The video is at $seconds") { WatchSessions.player.position == seconds && !WatchSessions.player.state.value.isBuffering }
    }

    /** Waits until this video plays, such as after the one before it. */
    fun awaitPlaying(videoId: String) {
        waitUntil("The video $videoId plays", timeoutMs = 60_000) { WatchSessions.player.state.value.let { it.videoId == videoId && it.isPlaying } }
        awaitProgress()
    }

    fun awaitPaused() = waitUntil("The video pauses") {
        val state = WatchSessions.player.state.value
        check(state.phase != PlayerState.Phase.ENDED) { "The video ended" }
        !state.isPlaying && !state.isPlaybackIntended
    }

    /** Where the player is on its page or in fullscreen, with the bars around its picture. */
    val bounds: Rect get() = app.screen.waitFor(name).bounds
    /** What a screen reader calls it. */
    val name get() = label("Settings.Player Settings.Sections.Player Controls")

    /** Taps a button of the player on its page or in fullscreen, whose controls may have to show first. */
    fun click(name: String) = withControls {
        // The page has buttons with the same name.
        app.screen.click(name, within = { it.isNamed(this.name) })
    }

    /** Keeps the controls on the video while [action] runs. */
    fun withControls(action: () -> Unit) {
        val controls = onMain { WatchSessions.current!!.model.controls }
        if (!onMain { controls.isShown }) {
            val video = bounds
            // Not where a button could show up below the finger.
            app.screen.tap(Point(video.centerX(), video.top + video.height() / 5))
            waitUntil("The controls show") { controls.isShown }
        }
        // They would hide again before a slow device has found the button.
        onMain { controls.isHeld = true }
        action()
        onMain { controls.isHeld = false }
    }

    /** What the system shows for the sound of the app, null without it. */
    val notification: Notification? get() = InstrumentationRegistry.getInstrumentation().targetContext.getSystemService(NotificationManager::class.java)
        .activeNotifications.map { it.notification }.find { it.extras.containsKey(Notification.EXTRA_MEDIA_SESSION) }

    fun awaitNotification(title: String) = waitUntil("The notification shows $title") {
        notification?.let { it.extras.getString(Notification.EXTRA_TITLE) == title && it.flags and Notification.FLAG_FOREGROUND_SERVICE != 0 } == true
    }

    /** What the buttons of [notification] do, as also the lock screen and other devices offer it. */
    val remote: MediaController.TransportControls get() {
        val token = BundleCompat.getParcelable(notification!!.extras, Notification.EXTRA_MEDIA_SESSION, MediaSession.Token::class.java)!!
        return MediaController(InstrumentationRegistry.getInstrumentation().targetContext, token).transportControls
    }

    /** [place] after the picture has arrived there. */
    fun awaitPlace(place: PlayerStage.Place) = waitUntil("The video gets to $place") { PlayerStage.place == place && !PlayerStage.mini.isMoving }
}
