package org.opentubex.app.player.engine

import kotlinx.serialization.Serializable
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.opentubex.app.player.engine.control.AbRange
import org.opentubex.app.player.engine.control.Chapter
import org.opentubex.app.player.engine.control.ChapterStep
import org.opentubex.app.player.engine.control.SeekHistory
import org.opentubex.app.player.engine.control.chapterTarget
import org.opentubex.app.player.engine.session.MediaAction
import org.opentubex.app.player.engine.session.MediaButtons
import org.opentubex.app.player.engine.source.DashDurations
import org.opentubex.app.player.engine.source.DataUri
import org.opentubex.app.player.engine.source.GoogleVideoHosts
import org.opentubex.app.player.engine.source.HlsPlaylists
import org.opentubex.app.player.engine.source.LegacyFormat
import org.opentubex.app.player.engine.source.LegacyFormats
import org.opentubex.app.player.engine.source.PlaybackSource
import org.opentubex.app.player.engine.source.TwitchAds
import org.opentubex.app.player.engine.source.TwitchRecording
import org.opentubex.app.player.engine.source.TwitchRewind
import org.opentubex.app.player.engine.tracks.AudioChoice
import org.opentubex.app.player.engine.tracks.AudioSelectionRules
import org.opentubex.app.player.engine.tracks.AudioStream
import org.opentubex.app.player.engine.tracks.HdrType
import org.opentubex.app.player.engine.tracks.Loudness
import org.opentubex.app.player.engine.tracks.PickedAudio
import org.opentubex.app.player.engine.tracks.QualityChoice
import org.opentubex.app.player.engine.tracks.VideoPolicy
import org.opentubex.app.player.engine.tracks.VideoSelectionRules
import org.opentubex.app.player.engine.tracks.VideoStream
import org.opentubex.app.player.engine.tracks.videoQuality

/** Compares the rules with what the shared JavaScript recorded, see _scripts/android/playerTestVectors.mjs. */
class PlayerRulesTest {
    @Serializable
    class Rules(
        val qualities: List<Quality>, val maxPixels: List<MaxPixels>, val autoFallbacks: List<AutoFallback>, val videoStreams: VideoStreams,
        val legacyFormats: List<Legacy>, val loudness: List<Gain>, val formatLoudness: List<FormatLoudness>, val fallbackUrls: List<FallbackUrl>,
        val hlsMaster: Playlist, val abRanges: List<Range>, val seekHistory: List<SeekStep>, val chapterTargets: List<ChapterTarget>,
        val mediaButtons: List<Buttons>, val twitchPlaylists: List<TwitchPlaylist>,
    )

    @Serializable class Quality(val width: Int, val height: Int, val quality: Int)
    @Serializable class MaxPixels(val limit: Int, val pixels: Long)
    @Serializable class AutoFallback(val shortSide: Int, val quality: Int)
    @Serializable class Format(val id: String, val codecs: String, val width: Int, val height: Int, val frameRate: Float, val bitrate: Int)
    @Serializable class Decoding(val powerEfficient: Boolean, val smooth: Boolean)
    @Serializable class Choice(
        val set: String, val device: String, val preferred: String, val fallback: String, val disabled: List<String>, val auto: List<String>,
        val start: Map<Int, String>,
    )
    @Serializable class VideoStreams(val formats: Map<String, List<Format>>, val devices: Map<String, Map<String, Decoding>>, val vectors: List<Choice>)
    @Serializable class Legacy(val sizes: List<List<Int?>>, val quality: Int, val index: Int)
    @Serializable class Gain(val db: Double?, val gain: Double)
    @Serializable class FormatLoudness(val id: String, val db: Double?)
    @Serializable class FallbackUrl(val url: String, val fallback: String?)
    @Serializable class Playlist(val input: String, val output: String)
    @Serializable class TwitchPlaylist(val input: String, val hasAd: Boolean, val output: String)
    @Serializable class Range(val start: Double?, val end: Double?, val problem: String?)
    @Serializable data class SeekEntry(val position: Double, val leftAt: Long, val stayed: Boolean)
    @Serializable class SeekStep(
        val action: String, val position: Double, val stayed: Boolean, val now: Long, val target: Double?, val index: Int, val entries: List<SeekEntry>, val listed: List<Double>,
    )
    @Serializable class ChapterTarget(val action: String, val position: Double, val target: Int?)
    @Serializable class Buttons(
        val buttons: List<String>, val available: List<String>, val actions: List<String>, val previous: String?, val next: String?, val extras: List<String>,
    )

    private val rules = Vectors.json.decodeFromString<Rules>(Vectors.text("player-rules.json"))

    @Test
    fun `names qualities and limits like the shared code`() {
        for (it in rules.qualities) assertEquals("${it.width}x${it.height}", it.quality, videoQuality(it.width, it.height))
        for (it in rules.maxPixels) assertEquals(it.pixels, VideoSelectionRules.maxPixels(it.limit))
        for (it in rules.autoFallbacks) assertEquals(it.quality, VideoSelectionRules.autoFallbackQuality(it.shortSide))
        assertEquals(480, VideoSelectionRules.networkLimit(metered = true, roaming = true, "720", "480"))
        assertEquals(720, VideoSelectionRules.networkLimit(metered = true, roaming = false, "720", "480"))
        assertNull(VideoSelectionRules.networkLimit(metered = false, roaming = false, "720", "480"))
        assertNull(VideoSelectionRules.networkLimit(metered = true, roaming = true, "none", "none"))
    }

    private fun streams(set: String, device: String, disabled: List<String>): List<VideoStream> = rules.videoStreams.formats.getValue(set).mapIndexed { index, it ->
        val decoding = rules.videoStreams.devices.getValue(device).getValue("${it.codecs} ${it.width}")
        VideoStream(
            index, it.id, it.width, it.height, it.frameRate, it.codecs, it.bitrate, hardware = decoding.powerEfficient, smooth = decoding.smooth,
            isDisabled = it.id in disabled,
        )
    }

    @Test
    fun `chooses the same video streams as the shared code`() {
        assertTrue(rules.videoStreams.vectors.size > 300)
        for (choice in rules.videoStreams.vectors) {
            val name = "${choice.set} on ${choice.device}, ${choice.preferred} or ${choice.fallback}, without ${choice.disabled}"
            val auto = VideoSelectionRules.autoStreams(
                streams(choice.set, choice.device, choice.disabled), VideoSelectionRules.codecPrefixes(choice.preferred),
                VideoSelectionRules.fallbackCodecPrefixes(choice.preferred, choice.fallback),
            )
            assertEquals(name, choice.auto.toSet(), auto.mapTo(HashSet()) { it.id })
            for ((quality, id) in choice.start) assertEquals("$name at $quality", id, VideoSelectionRules.streamForQuality(auto, quality)?.id)
        }
    }

    @Test
    fun `applies limits, picks and high dynamic range to the video`() {
        val all = streams("all", "everything", emptyList())
        fun ids(state: VideoPolicy.State, streams: List<VideoStream> = all): List<String> =
            VideoPolicy.decide(streams, state).let { decision -> (listOfNotNull(decision.fixed) + decision.auto).map { streams.first { s -> s.index == it }.id } }
        val vp9 = VideoPolicy.State(preferredCodec = "vp9")
        assertEquals(listOf("302"), ids(vp9.copy(choice = QualityChoice.Fixed(1080), networkLimit = 720)))
        assertEquals(setOf("302", "244", "243", "278"), ids(vp9.copy(networkLimit = 720)).toSet())
        // A picked format plays although another codec is preferred, until the limit of another network applies.
        assertEquals(listOf("299"), ids(vp9.copy(choice = QualityChoice.Exact("299", 1080))))
        assertEquals(listOf("302"), ids(vp9.copy(choice = QualityChoice.Exact("299", 1080), networkLimit = 720)))
        assertEquals(listOf("303"), ids(vp9.copy(choice = QualityChoice.Exact("299", 1080), disabledFormats = setOf("299"))))
        assertEquals(listOf("278"), ids(vp9.copy(choice = QualityChoice.Lowest)))
        // A small player does not load more than it can show.
        assertEquals(setOf("243", "278"), ids(vp9.copy(viewportWidth = 600, viewportHeight = 338)).toSet())
        assertEquals(listOf("303"), ids(vp9.copy(supportsAuto = false, autoFallback = 1080)))

        val hdr = all.take(6).map { it.copy(index = it.index + 100, id = "hdr-${it.id}", hdr = HdrType.HDR) }
        assertTrue(ids(vp9.copy(prefersHdr = true), all + hdr).all { it.startsWith("hdr-") })
        assertTrue(ids(vp9, all + hdr).none { it.startsWith("hdr-") })
        assertTrue("SDR plays on an HDR display", ids(vp9.copy(prefersHdr = true)).isNotEmpty())
        val failed = vp9.copy(prefersHdr = true, disabledFormats = hdr.mapTo(HashSet()) { it.id })
        assertTrue("SDR takes over from HDR that failed", ids(failed, all + hdr).none { it.startsWith("hdr-") })
    }

    private fun audio(id: String, language: String?, original: Boolean = false, dub: Boolean = false, codecs: String = "opus", bitrate: Int = 100, drc: Boolean = false) =
        AudioStream(0, id, "$language${if (drc) " (Stable Volume)" else ""}", language, codecs, bitrate, isOriginal = original, isDub = dub, hasRoles = original || dub, isDrc = drc)

    @Test
    fun `plays the original audio unless the viewer wants another one`() {
        val streams = listOf(
            audio("de", "de", dub = true), audio("en-low", "en", original = true, bitrate = 50), audio("en-aac", "en", original = true, codecs = "mp4a.40.2", bitrate = 130),
            audio("en-drc", "en", original = true, bitrate = 200, drc = true), audio("en", "en", original = true, bitrate = 140), audio("no", "no", dub = true),
        )
        fun chosen(choice: AudioChoice, from: List<AudioStream> = streams) = AudioSelectionRules.choose(from, choice)?.id
        assertEquals("en", chosen(AudioChoice()))
        assertEquals("de", chosen(AudioChoice(picked = PickedAudio("de", "de"))))
        assertEquals("de", chosen(AudioChoice(picked = PickedAudio("Deutsch (dubbed)", "de-DE"))))
        assertEquals("en-drc", chosen(AudioChoice(picked = PickedAudio("en (Stable Volume)", null))))
        assertEquals("de", chosen(AudioChoice(channelLanguage = "de")))
        assertEquals("en", chosen(AudioChoice(picked = PickedAudio(null, AudioSelectionRules.ORIGINAL), channelLanguage = "de")))
        assertEquals("en", chosen(AudioChoice(dubLanguages = listOf("en", "de"))))
        assertEquals("no", chosen(AudioChoice(dubLanguages = listOf("nb", "de"))))
        assertEquals("en", chosen(AudioChoice(dubLanguages = listOf("fr"))))
        assertEquals("only", chosen(AudioChoice(channelLanguage = "de"), listOf(audio("only", null))))

        fun stable(choice: AudioChoice) = chosen(choice.copy(stableVolume = true))
        assertEquals("en-drc", stable(AudioChoice()))
        assertEquals("en-drc", stable(AudioChoice(channelLanguage = AudioSelectionRules.ORIGINAL)))
        assertEquals("the dub has no such version", "de", stable(AudioChoice(channelLanguage = "de")))
        assertEquals("the viewer picked the original", "en", stable(AudioChoice(picked = PickedAudio("en", null))))

        val surround = audio("surround", "en", original = true, codecs = "ec-3").copy(channels = 6)
        val stereo = audio("stereo", "en", original = true).copy(channels = 2)
        assertEquals("stereo", chosen(AudioChoice(), listOf(surround, stereo)))
        assertEquals("surround", chosen(AudioChoice(picked = PickedAudio("en", null, channels = 6)), listOf(surround, stereo)))
        assertEquals("another source labels it differently", "surround", chosen(AudioChoice(picked = PickedAudio(null, null, channels = 6)), listOf(surround, stereo)))
        assertEquals("another source lacks it", "stereo", chosen(AudioChoice(picked = PickedAudio("en", null, channels = 6)), listOf(stereo)))

        assertEquals("de", AudioSelectionRules.languageToSave(streams, "de"))
        assertEquals(AudioSelectionRules.ORIGINAL, AudioSelectionRules.languageToSave(streams, "en"))
        assertNull(AudioSelectionRules.languageToSave(listOf(streams[1], streams[4]), "en"))
        assertEquals(listOf("de", "en", "en-drc", "no"), AudioSelectionRules.distinctTracks(streams).map { it.id })
    }

    @Test
    fun `turns loud videos down like the shared code`() {
        for (it in rules.loudness) assertEquals(it.gain, Loudness.gain(it.db).toDouble(), 1e-6)
        val byFormat = mapOf("251-en.4" to 1.5, "en.4" to 2.5, "" to 3.5)
        for (it in rules.formatLoudness) assertEquals(it.id, it.db, Loudness.ofFormat(byFormat, it.id))
    }

    @Test
    fun `picks legacy formats like the shared code`() {
        for (it in rules.legacyFormats) {
            val formats = it.sizes.mapIndexed { index, (width, height) -> LegacyFormat("$index", width = width, height = height, bitrate = 1000.0 + index) }
            assertEquals("${it.sizes} at ${it.quality}", "${it.index}", LegacyFormats.forQuality(formats, it.quality)?.url)
        }
        assertEquals(0L, LegacyFormats.availabilityWaitMs(LegacyFormat("a"), 5_999))
        assertEquals(3000L, LegacyFormats.availabilityWaitMs(LegacyFormat("a", availableAt = 8.0), 5_999))
        assertNull(LegacyFormats.availabilityWaitMs(LegacyFormat("a", availableAt = 100.0), 5_999))
    }

    @Test
    fun `switches googlevideo servers and asks for ranges like the shared code`() {
        for (it in rules.fallbackUrls) assertEquals(it.url, it.fallback, GoogleVideoHosts.fallbackUrl(it.url))
        val url = rules.fallbackUrls.first().url
        assertEquals(url, GoogleVideoHosts.avoidUnreachable(url))
        assertTrue(GoogleVideoHosts.markUnreachable(url))
        assertEquals(rules.fallbackUrls.first().fallback, GoogleVideoHosts.avoidUnreachable(url))
        assertFalse("Without a backup server there is nothing else to ask", GoogleVideoHosts.markUnreachable("https://rr1---sn-a.googlevideo.com/videoplayback?itag=1"))
        GoogleVideoHosts.forgetUnreachable()
        assertEquals(url, GoogleVideoHosts.avoidUnreachable(url))

        assertEquals("$url&range=100-199", GoogleVideoHosts.withRange(url, 100, 100))
        assertEquals("$url&range=100-", GoogleVideoHosts.withRange(url, 100, null))
        assertEquals(url, GoogleVideoHosts.withRange(url, 0, null))
        assertTrue(GoogleVideoHosts.supportsRangeParameter(url))
        for (other in listOf("https://rr1---sn-a.googlevideo.com/videoplayback/id/1/file/seg.ts", "https://invidious.test/videoplayback?host=x.googlevideo.com",
            "http://rr1.googlevideo.com/videoplayback?a=b", "https://evilgooglevideo.com/videoplayback?a=b")) assertFalse(other, GoogleVideoHosts.supportsRangeParameter(other))
    }

    @Test
    fun `reads data URIs with text and with bytes`() {
        assertEquals("a+b,ü", DataUri.text("data:text/plain,a+b%2C%C3%BC"))
        assertArrayEquals("a+b,ü".toByteArray(), DataUri.bytes("data:text/plain,a+b,%C3%BC"))
        assertArrayEquals("a,ü".toByteArray(), DataUri.bytes("data:text/plain,a%2Cü"))
        assertArrayEquals("ü".toByteArray() + 0xFF.toByte(), DataUri.bytes("data:application/octet-stream,ü%FF"))
        val key = ByteArray(16) { (0xF8 + it).toByte() }
        assertArrayEquals(key, DataUri.bytes("data:application/octet-stream;base64," + java.util.Base64.getEncoder().encodeToString(key)))
        assertArrayEquals(key, DataUri.bytes("data:application/octet-stream," + key.joinToString("") { "%%%02X".format(it) }))
    }

    @Test
    fun `corrects HLS playlists like the shared code`() {
        assertEquals(rules.hlsMaster.output, HlsPlaylists.fix(rules.hlsMaster.input, "https://a.test/master.m3u8", usesMutedSegments = false))
        val media = "#EXTM3U\n#EXTINF:5,\nhttps://proxy.test/videoplayback?itag=95&hls_chunk_host=rr1.c.youtube.com&file=seg.ts&sq=1\n#EXTINF:5,\n4-unmuted.ts"
        assertEquals(
            "#EXTM3U\n#EXTINF:5,\nhttps://proxy.test/videoplayback/itag/95/host/rr1.googlevideo.com/hls_chunk_host/rr1.c.youtube.com/sq/1/file/seg.ts\n#EXTINF:5,\n4-muted.ts",
            HlsPlaylists.fix(media, "https://proxy.test/playlist?local=true", usesMutedSegments = true),
        )
        assertEquals(media, HlsPlaylists.fix(media, "https://proxy.test/playlist", usesMutedSegments = false))
    }

    @Test
    fun `gives DASH manifests without a readable duration one`() {
        val period = """<Period id="0"><SegmentTemplate duration="5000" timescale="1000"/></Period>"""
        assertEquals(
            """<MPD type="static" minBufferTime="PT1.500S" mediaPresentationDuration="PT120.5S">$period</MPD>""",
            DashDurations.complete("""<MPD type="static" minBufferTime="PT1.500S" mediaPresentationDuration="PTNaNS">$period</MPD>""", 120.5),
        )
        assertEquals("""<MPD mediaPresentationDuration="PT4294967296S">$period</MPD>""", DashDurations.complete("""<MPD mediaPresentationDuration="PT">$period</MPD>""", null))
        for (complete in listOf(
            """<MPD type="static" mediaPresentationDuration="P0Y0M0DT0H3M1.63S">$period</MPD>""",
            """<MPD type="static"><Period start="PT0S" duration="PT30S"/></MPD>""",
            """<MPD type="dynamic" minimumUpdatePeriod="PT5S">$period</MPD>""",
        )) assertEquals(complete, DashDurations.complete(complete, 10.0))
    }

    @Test
    fun `leaves out the ads of Twitch only while another playlist can come`() {
        for (it in rules.twitchPlaylists) {
            assertEquals(it.input, it.hasAd, TwitchAds.hasAd(it.input))
            assertEquals(it.output, TwitchAds.stripTrailingAds(it.input))
        }
        val (stream, withAd) = rules.twitchPlaylists
        var now = 0L
        var reports = 0
        val ads = TwitchAds({ now }) { reports++ }
        assertEquals(stream.input, ads.hide(stream.input))
        assertEquals(withAd.output, ads.hide(withAd.input))
        now = 9_000
        assertEquals(withAd.output, ads.hide(withAd.input))
        now = 11_000
        assertEquals("The stream must not stand still", withAd.input, ads.hide(withAd.input))
        assertEquals(1, reports)
        now = 70_000
        assertEquals(withAd.output, ads.hide(withAd.input))
        assertEquals(2, reports)
    }

    @Test
    fun `rewinds a Twitch stream into its recording and back`() {
        val live = PlaybackSource(manifestSrc = "live", isLive = true, twitchLiveLogin = "a", twitchLiveRecording = TwitchRecording("recording", 1_000_000))
        val rewind = TwitchRewind(live)
        val windowStart = 1_600_000L
        assertEquals(600.0, rewind.earlierSeconds(windowStart), 0.0)
        assertNull(rewind.switchFor(5.0, 30.0, windowStart))
        assertNull("Falling a little behind is no seek", rewind.switchFor(-0.4, 30.0, windowStart))
        val back = rewind.switchFor(-100.0, 30.0, windowStart)!!
        assertEquals("recording", back.source.manifestSrc)
        assertEquals(500.0, back.startSeconds!!, 0.0)
        assertEquals("The recording has it all", 0.0, rewind.earlierSeconds(windowStart), 0.0)
        assertNull(rewind.switchFor(100.0, 650.0, null))
        val forward = rewind.switchFor(700.0, 650.0, null)!!
        assertEquals(live, forward.source)
        assertNull(forward.startSeconds)
        assertNull(rewind.switchToLive())
        assertNull("Without a recording there is nothing to go back to", TwitchRewind(live.copy(twitchLiveRecording = null)).switchFor(-100.0, 30.0, windowStart))
    }

    @Test
    fun `checks ranges, seek history and chapters like the shared code`() {
        for (it in rules.abRanges) {
            val problem = when (it.problem) {
                null -> null
                "outside-duration" -> AbRange.Problem.OUTSIDE_DURATION
                else -> AbRange.Problem.END_NOT_AFTER_START
            }
            assertEquals("${it.start} to ${it.end}", problem, AbRange(it.start, it.end).problem(100.0))
        }
        assertEquals(AbRange(4.95, 5.0), AbRange(end = 5.0).withStart(6.0, 0.0..100.0))
        assertEquals("A shorter source took over", AbRange(50.0, 100.0), AbRange(end = 100.0).withStart(200.0, 0.0..50.0))
        assertEquals(AbRange(5.0, 100.0), AbRange(start = 5.0).withEnd(200.0, 0.0..100.0))

        var history = SeekHistory()
        for ((number, step) in rules.seekHistory.withIndex()) {
            val target = when (step.action) {
                "jump" -> null.also { history = history.jump(step.position, step.stayed, step.now) }
                else -> (if (step.action == "back") history.back(step.position, step.stayed, step.now) else history.forward(step.position, step.stayed, step.now))
                    ?.also { history = it.history }?.target
            }
            assertEquals("step $number", step.target, target)
            assertEquals("step $number", step.index, history.index)
            assertEquals("step $number", step.entries, history.entries.map { SeekEntry(it.position, it.leftAt, it.hasStayed) })
            assertEquals("step $number", step.listed, history.listed.map(SeekHistory.Entry::position))
        }

        val chapters = listOf(0.0, 10.0, 30.0).map { Chapter("", it) }
        for (it in rules.chapterTargets) assertEquals("${it.action} at ${it.position}", it.target, chapterTarget(chapters, it.position, ChapterStep.valueOf(it.action.uppercase())))
    }

    @Test
    fun `lays out the media buttons like the shared code`() {
        for (it in rules.mediaButtons) {
            val available = it.available.mapTo(HashSet()) { id -> MediaAction.entries.first { action -> action.id == id } }
            val actions = MediaButtons.actions(it.buttons, available)
            assertEquals(it.actions, actions.map(MediaAction::id))
            val layout = MediaButtons.layout(actions, available)
            // The shared code calls the video's own buttons previous and next.
            assertEquals(it.previous, layout.previous?.id?.removeSuffix("track"))
            assertEquals(it.next, layout.next?.id?.removeSuffix("track"))
            assertEquals(it.extras, layout.extras.take(2).map(MediaAction::id))
        }
    }
}
