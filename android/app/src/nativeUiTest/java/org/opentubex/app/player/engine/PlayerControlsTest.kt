package org.opentubex.app.player.engine

import android.view.KeyEvent
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.opentubex.app.player.engine.audio.AudioSpectrum
import org.opentubex.app.player.engine.audio.OutputProcessor
import org.opentubex.app.player.engine.control.LiveEdge
import org.opentubex.app.player.engine.control.PauseWhenMuted
import org.opentubex.app.player.engine.control.SeekHistories
import org.opentubex.app.player.engine.control.SeekHistory
import org.opentubex.app.player.engine.control.SleepMode
import org.opentubex.app.player.engine.control.SleepTimer
import org.opentubex.app.player.engine.session.HeadsetKeys
import org.opentubex.app.player.engine.session.MediaAction
import org.opentubex.app.player.engine.session.MediaButtons
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin

class PlayerControlsTest {
    private var now = 1_000_000L

    private fun playback(position: Double = 0.0, isPlaying: Boolean = true, videoId: String = "a", speed: Float = 1f) =
        SleepTimer.Playback(videoId, position, speed, isPlaying)

    @Test
    fun `a sleep timer counts playing time only`() {
        val timer = SleepTimer { now }
        assertFalse("Not a duration that the slider has", timer.start(SleepMode.Duration(7), playback()))
        assertTrue(timer.start(SleepMode.Duration(5), playback()))
        assertEquals(300_000L, timer.nextCheckMs(playback()))
        now += 100_000
        assertEquals(200_000L, timer.state.remainingMs)
        assertEquals(SleepTimer.Action.None, timer.update(playback(isPlaying = false)))
        now += 1_000_000
        assertEquals("It stands still while paused", 200_000L, timer.state.remainingMs)
        assertNull(timer.nextCheckMs(playback(isPlaying = false)))
        // It goes on with the next video.
        assertEquals(SleepTimer.Action.None, timer.update(playback(videoId = "b")))
        now += 200_000
        assertEquals(SleepTimer.Action.Expire(), timer.update(playback(videoId = "b")))
        assertNull(timer.state.mode)
    }

    @Test
    fun `a sleep timer ends with its video or chapter`() {
        val timer = SleepTimer { now }
        assertTrue(timer.start(SleepMode.EndOfVideo("a"), playback()))
        assertFalse("Another video ended", timer.takeEndOfVideo("b"))
        assertTrue(timer.takeEndOfVideo("a"))
        assertFalse(timer.takeEndOfVideo("a"))

        assertFalse("The chapter is over", timer.start(SleepMode.EndOfChapter("a", 10.0), playback(position = 20.0)))
        assertTrue(timer.start(SleepMode.EndOfChapter("a", 30.0), playback(position = 20.0)))
        assertEquals(4975L, timer.nextCheckMs(playback(position = 20.0, speed = 2f)))
        assertEquals(SleepTimer.Action.Expire(29.95), timer.update(playback(position = 29.96)))

        timer.start(SleepMode.EndOfChapter("a", 30.0), playback(position = 20.0))
        timer.onSeeked(playback(position = 40.0))
        assertNull("The viewer left the chapter", timer.state.mode)
        timer.start(SleepMode.EndOfChapter("a", 30.0), playback(position = 20.0))
        timer.update(playback(videoId = "b"))
        assertNull(timer.state.mode)
    }

    @Test
    fun `the keys of headphones that skip videos seek instead`() = runTest {
        val done = mutableListOf<String>()
        val keys = HeadsetKeys(this, { done += it.name }, { done += "toggle" })
        fun press(keyCode: Int, isRepeated: Boolean = false, canSeek: Boolean = true) = 
            keys.onKey(keyCode, isRepeated, MediaAction.REWIND.takeIf { canSeek }, MediaAction.FAST_FORWARD.takeIf { canSeek })

        assertTrue(press(KeyEvent.KEYCODE_MEDIA_NEXT))
        assertTrue(press(KeyEvent.KEYCODE_MEDIA_PREVIOUS))
        assertEquals(listOf("FAST_FORWARD", "REWIND"), done)
        assertFalse("They skip videos as usual", press(KeyEvent.KEYCODE_MEDIA_NEXT, canSeek = false))
        assertFalse("A press of its own", press(KeyEvent.KEYCODE_MEDIA_PAUSE))

        done.clear()
        // One press of the only button toggles once no second one follows, and holding it is not one.
        press(KeyEvent.KEYCODE_HEADSETHOOK)
        press(KeyEvent.KEYCODE_HEADSETHOOK, isRepeated = true)
        assertEquals(emptyList<String>(), done)
        advanceUntilIdle()
        assertEquals(listOf("toggle"), done)

        done.clear()
        press(KeyEvent.KEYCODE_HEADSETHOOK)
        advanceTimeBy(200)
        press(KeyEvent.KEYCODE_HEADSETHOOK)
        advanceUntilIdle()
        assertEquals(listOf("FAST_FORWARD"), done)

        done.clear()
        press(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE)
        assertFalse(press(KeyEvent.KEYCODE_MEDIA_PAUSE))
        advanceUntilIdle()
        assertEquals("The press must not undo the pause", emptyList<String>(), done)
    }

    @Test
    fun `the keys of headphones skip videos without buttons for it`() {
        val skips = setOf(MediaAction.PREVIOUS, MediaAction.NEXT)
        val seeks = setOf(MediaAction.REWIND, MediaAction.FAST_FORWARD)
        fun keys(vararg buttons: String, available: Set<MediaAction> = skips + seeks, prefersSeek: Boolean = false) =
            MediaButtons.headphoneKeys(available, buttons.toList(), prefersSeek)
        assertEquals("Android skips them", null to null, keys("previoustrack", "nexttrack", "seekbackward"))
        assertEquals(MediaAction.PREVIOUS to MediaAction.NEXT, keys("seekbackward", "seekforward"))
        assertEquals("Previous is not on its own side", MediaAction.PREVIOUS to null, keys("seekbackward", "nexttrack", "previoustrack"))
        assertEquals("No other videos", null to null, keys("seekbackward", available = seeks))
        assertEquals(MediaAction.REWIND to MediaAction.FAST_FORWARD, keys("previoustrack", "nexttrack", prefersSeek = true))
        assertEquals("a live stream", MediaAction.PREVIOUS to MediaAction.NEXT, keys("mark", available = skips, prefersSeek = true))
    }

    @Test
    fun `unmuting only resumes what muting paused`() {
        var isPlaying = true
        var isEnabled = true
        val control = PauseWhenMuted({ isEnabled }, { isPlaying }, { isPlaying = false }, { isPlaying = true })
        control.setDeviceMuted(true, isFirst = true)
        assertTrue("The first reading only tells the state", isPlaying)
        control.setDeviceMuted(false)
        control.setDeviceMuted(true)
        assertFalse(isPlaying)
        control.setPlayerMuted(true)
        control.setDeviceMuted(false)
        assertFalse("The player is still muted", isPlaying)
        control.setPlayerMuted(false)
        assertTrue(isPlaying)

        control.setPlayerMuted(true)
        control.forget() // The viewer paused it.
        control.setPlayerMuted(false)
        assertFalse(isPlaying)

        control.setPlayerMuted(true)
        isPlaying = true
        control.setPlayerMuted(false, isFirst = true) // Another video starts with sound.
        assertTrue(isPlaying)
        control.setPlayerMuted(true)
        assertFalse(isPlaying)
        control.setPlayerMuted(false)

        isPlaying = true
        isEnabled = false
        control.setPlayerMuted(true)
        assertTrue(isPlaying)
    }

    @Test
    fun `a drag leaves its starting position once`() {
        val histories = SeekHistories()
        fun note(from: Double, to: Double, atMs: Long, scrubs: Boolean = false) = histories.note("a", from, to, scrubs, atMs, atMs)
        note(100.0, 110.0, 0)
        assertTrue("Short seeks only adjust the position", histories["a"].entries.isEmpty())
        note(110.0, 118.0, 500)
        assertEquals("Together they are far enough", listOf(100.0), histories["a"].entries.map { it.position })
        note(118.0, 300.0, 5000)
        histories.startJump()
        note(300.0, 500.0, 20_000, scrubs = true)
        note(500.0, 700.0, 25_000, scrubs = true)
        assertEquals("The finger rested, and then went on", listOf(100.0, 118.0, 300.0), histories["a"].entries.map { it.position })
        assertEquals(300.0, histories.step("a", 700.0, forward = false, 30_000, 1)!!, 0.0)
        assertEquals(700.0, histories.step("a", 305.0, forward = true, 40_000, 2)!!, 0.0)
        assertNull(histories.step("b", 1.0, forward = false, 50_000, 3))
    }

    @Test
    fun `an incognito tab keeps its seek history to itself until it closes`() {
        val histories = SeekHistories()
        val key = SeekHistories.incognitoKey("tab-1", "a")
        histories.note(key, 100.0, 300.0, false, 0, 0)
        histories.startJump()
        histories.note(SeekHistories.incognitoKey("tab-10", "a"), 400.0, 600.0, false, 9000, 9000)
        assertTrue(histories["a"].entries.isEmpty())
        histories.forgetIncognito("tab-1")
        assertTrue(histories[key].entries.isEmpty())
        assertEquals(1, histories[SeekHistories.incognitoKey("tab-10", "a")].entries.size)
    }

    @Test
    fun `lists only the places the viewer stayed at and the one they left last`() {
        val histories = SeekHistories()
        var now = 0L
        var position = 100.0
        fun seek(target: Double, after: Long, isScrubbing: Boolean = false) {
            now += after
            histories.note("video", position, target, isScrubbing, now, now)
            position = target
        }
        fun listed() = histories["video"].listed.map(SeekHistory.Entry::position)

        // The video opened at the first place, however soon the viewer leaves it.
        seek(300.0, 1000)
        seek(500.0, 2000)
        assertEquals(listOf(300.0, 100.0), listed())
        seek(700.0, 2000)
        assertEquals(listOf(500.0, 100.0), listed())

        // Short seeks adjust the position without restarting the stay, even right after the jump.
        seek(702.0, 500)
        seek(705.0, 3500)
        seek(900.0, 1100)
        assertEquals(listOf(705.0, 100.0), listed())
        seek(1200.0, 2000)
        assertEquals(listOf(900.0, 705.0, 100.0), listed())
        assertEquals(listOf(100.0, 300.0, 500.0, 705.0, 900.0), histories["video"].entries.map(SeekHistory.Entry::position))

        // Undo also returns to the places in between, and passing a listed one keeps it.
        for (target in listOf(900.0, 705.0, 500.0)) {
            assertEquals(target, histories.step("video", position, forward = false, now, now)!!, 0.0)
            position = target
        }
        assertEquals(listOf(1200.0, 705.0, 500.0, 100.0), listed())
    }

    @Test
    fun `Picture-in-Picture keeps the buttons that the viewer prefers, or offers the others`() {
        val skips = setOf(MediaAction.PREVIOUS, MediaAction.NEXT)
        val seeks = setOf(MediaAction.REWIND, MediaAction.FAST_FORWARD)
        assertEquals(MediaAction.PREVIOUS to MediaAction.NEXT, MediaButtons.pictureInPicture(skips + seeks, prefersSeek = false))
        assertEquals(MediaAction.REWIND to MediaAction.FAST_FORWARD, MediaButtons.pictureInPicture(skips + seeks, prefersSeek = true))
        assertEquals("a live stream", MediaAction.PREVIOUS to MediaAction.NEXT, MediaButtons.pictureInPicture(skips, prefersSeek = true))
        assertEquals("the first video of a playlist", MediaAction.REWIND to MediaAction.NEXT, MediaButtons.pictureInPicture(seeks + MediaAction.NEXT, prefersSeek = false))
    }

    @Test
    fun `the live edge moves smoothly between the steps of the playlist`() {
        val edge = LiveEdge()
        // The playlist adds a segment of six seconds every six seconds. Playback stays two seconds behind.
        for (second in 0..30) {
            val listed = 100.0 + second / 6 * 6
            val behind = edge.measure(listed, 100.0 + second - 0.5, 6.0, now + second * 1000)
            assertEquals("after $second seconds", 0.0, behind, 0.0)
        }
        assertTrue(edge.isAtEdge)
        assertEquals("a paused video falls behind", 11.5, edge.measure(136.0, 129.5, 6.0, now + 41_000), 6.0)
        assertFalse(edge.isAtEdge)
        assertTrue("it takes a second to count as live again", edge.measure(136.0, 134.5, 6.0, now + 42_000) > 0)
    }

    @Test
    fun `a boost rounds off peaks instead of cutting them`() {
        assertEquals(1000, OutputProcessor.amplify(1000f, 1f).toInt())
        assertEquals(2000, OutputProcessor.amplify(1000f, 2f).toInt())
        val peaks = listOf(14_000f, 20_000f, 26_000f, 32_767f).map { OutputProcessor.amplify(it, 2f).toInt() }
        assertEquals("Louder stays louder", peaks.sorted().distinct(), peaks)
        assertTrue(peaks.last() < 32_767)
        assertEquals(-peaks[2].toDouble(), OutputProcessor.amplify(-26_000f, 2f).toDouble(), 1.0)
    }

    @Test
    fun `the spectrum finds the frequency of a tone`() {
        val real = FloatArray(AudioSpectrum.SIZE) { sin(2 * PI * 20 * it / AudioSpectrum.SIZE).toFloat() }
        val imaginary = FloatArray(AudioSpectrum.SIZE)
        AudioSpectrum.transform(real, imaginary)
        val strengths = (0 until AudioSpectrum.SIZE / 2).map { abs(real[it]) + abs(imaginary[it]) }
        assertEquals(20, strengths.indexOf(strengths.max()))
        assertTrue(strengths.filterIndexed { bin, _ -> bin != 20 }.all { it < 0.01f })
    }
}
