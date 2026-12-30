package org.opentubex.app.player.engine.tracks

/** One audio encoding of the current source. */
data class AudioStream(
    /** Its position among the audio streams of the source. */
    val index: Int,
    /** The ID of the format in the manifest, by which YouTube's loudness of a track is found. */
    val id: String?,
    val label: String?,
    val language: String?,
    val codecs: String?,
    val bitrate: Int,
    val channels: Int = 0,
    val isOriginal: Boolean = false,
    val isDub: Boolean = false,
    /** Whether its roles are known, which HLS does not tell. */
    val hasRoles: Boolean = false,
    /** Marked as the default of an HLS playlist. */
    val isPrimary: Boolean = false,
    val isSpatial: Boolean = false,
    /** Evens out loud and quiet parts, which YouTube calls Stable Volume. */
    val isDrc: Boolean = false,
    val isVoiceBoost: Boolean = false,
    val isDisabled: Boolean = false,
) {
    /** Whether the viewer cannot tell the tracks apart. */
    fun isSameTrack(other: AudioStream) = label == other.label && language == other.language && channels == other.channels && isSpatial == other.isSpatial

    /** Whether it is the Stable Volume version of [track]. Videos with a single track leave out its name. */
    fun isStableVolumeOf(track: AudioStream) = isDrc && (label == STABLE_VOLUME || label == "${track.label} ($STABLE_VOLUME)")

    companion object {
        const val STABLE_VOLUME = "Stable Volume"
    }
}

/** An audio track the viewer picked, to find it again in another source of the video. */
data class PickedAudio(
    val label: String?,
    /** [AudioSelectionRules.ORIGINAL], a language, or null when the video has only one. */
    val language: String?,
    /** Tells surround sound from stereo. Null where only the track is known. */
    val channels: Int? = null,
    val isSpatial: Boolean = false,
)

/** Which audio track to play, see src/renderer/helpers/player/defaultAudioTrack.js. */
data class AudioChoice(
    val picked: PickedAudio? = null,
    /** The language saved for the channel, or [AudioSelectionRules.ORIGINAL]. */
    val channelLanguage: String? = null,
    /** The languages the viewer reads, when dubs replace original audio in other languages. */
    val dubLanguages: List<String>? = null,
    /** Whether Stable Volume replaces a track that the viewer did not pick. */
    val stableVolume: Boolean = false,
)

internal object AudioSelectionRules {
    /** Stands for the audio that each video was made with, instead of a language. */
    const val ORIGINAL = "original"

    private val CODEC_PRIORITIES = listOf("opus", "mp4a", "ec-3", "ac-3")

    /** YouTube still uses older codes for Hebrew, and the macro language for both forms of Norwegian. */
    private val LANGUAGE_ALIASES = mapOf(
        "he" to setOf("iw"), "iw" to setOf("he"),
        "nb" to setOf("no"), "nn" to setOf("no"), "no" to setOf("nb", "nn"),
    )

    private fun baseLanguage(language: String) = language.replace('_', '-').lowercase().substringBefore('-')

    fun isSameLanguage(a: String, b: String): Boolean {
        val base = baseLanguage(a)
        val other = baseLanguage(b)
        return base == other || other in LANGUAGE_ALIASES[base].orEmpty()
    }

    private fun findByLocale(streams: List<AudioStream>, locale: String): AudioStream? {
        val normalized = locale.replace('_', '-').lowercase()
        val tagged = streams.filter { it.language != null }
        return tagged.firstOrNull { it.language!!.replace('_', '-').lowercase() == normalized }
            ?: tagged.firstOrNull { baseLanguage(it.language!!) == baseLanguage(normalized) }
            ?: tagged.firstOrNull { isSameLanguage(it.language!!, normalized) }
    }

    /** DASH and SABR mark the original track by its role, HLS by the default rendition. Muxed streams mark none. */
    private fun originals(streams: List<AudioStream>): List<AudioStream> =
        streams.filter(AudioStream::isOriginal).ifEmpty { streams.filter(AudioStream::isPrimary) }.ifEmpty { streams }

    /** What to save for a track of the video: its language or [ORIGINAL], null when the video has one language only. */
    fun languageToSave(streams: List<AudioStream>, language: String?): String? {
        val languages = streams.mapNotNullTo(HashSet()) { stream -> stream.language?.takeIf { it.isNotEmpty() && it != "und" } }
        if (languages.size < 2 || language == null || language !in languages) return null
        val original = originals(streams)
        return if (original.size != streams.size && original.any { it.language == language }) ORIGINAL else language
    }

    /**
     * The streams of the track to play: the one the viewer picked for the video,
     * else the one in the channel's language, else a dub in a readable language
     * when the original audio is in none, else the original audio. Unless the
     * viewer picked it, its Stable Volume version can replace it.
     */
    fun streamsToPlay(streams: List<AudioStream>, choice: AudioChoice): List<AudioStream> {
        val playable = streams.filterNot(AudioStream::isDisabled).ifEmpty { streams }
        val track = trackToPlay(playable, choice)
        if (!choice.stableVolume || choice.picked != null) return track
        return playable.filter { stream -> track.any(stream::isStableVolumeOf) }.ifEmpty { track }
    }

    private fun trackToPlay(playable: List<AudioStream>, choice: AudioChoice): List<AudioStream> {
        choice.picked?.label?.let { label ->
            playable.filter { it.label == label }.ifEmpty { null }?.let { return it }
        }
        val original = originals(playable)
        // HLS dubs have no roles, unlike its descriptive tracks.
        val dubs = playable.filter { it !in original && if (it.hasRoles) it.isDub else !it.isPrimary }
        val candidates = original + dubs
        fun trackOf(stream: AudioStream) = candidates.filter { it.language == stream.language && it.label == stream.label }

        // Another source of the video can label its tracks differently, or lack the picked one.
        for (language in listOfNotNull(choice.picked?.language, choice.channelLanguage)) {
            if (language == ORIGINAL) return original
            findByLocale(candidates, language)?.let { return trackOf(it) }
        }
        if (choice.dubLanguages == null || original.size == playable.size) return original
        return readableDub(original, dubs, choice.dubLanguages)?.let(::trackOf) ?: original
    }

    private fun readableDub(originals: List<AudioStream>, dubs: List<AudioStream>, readable: List<String>): AudioStream? {
        val language = originals.firstNotNullOfOrNull { stream -> stream.language?.takeIf { it.isNotEmpty() && it != "und" } } ?: return null
        if (readable.any { isSameLanguage(it, language) }) return null
        return readable.firstNotNullOfOrNull { wanted -> dubs.firstOrNull { it.language != null && isSameLanguage(wanted, it.language) } }
    }

    /** The stream with the best sound of the track to play, in the channels that the viewer picked where it has them. */
    fun choose(streams: List<AudioStream>, choice: AudioChoice): AudioStream? {
        val track = streamsToPlay(streams, choice)
        val picked = choice.picked?.let { picked -> track.filter { it.channels == picked.channels && it.isSpatial == picked.isSpatial } }.orEmpty()
        return picked.ifEmpty { track }.minWithOrNull(
            // Processed variants of a track only play when they were picked or preferred.
            compareBy<AudioStream>({ it.isDrc || it.isVoiceBoost }, { codecPriority(it.codecs) }).thenByDescending(AudioStream::bitrate)
        )
    }

    private fun codecPriority(codecs: String?): Int {
        val family = codecs.orEmpty().substringBefore('.')
        return CODEC_PRIORITIES.indexOf(family).let { if (it < 0) CODEC_PRIORITIES.size else it }
    }

    /** One entry for each track the viewer can tell apart, with its best stream. */
    fun distinctTracks(streams: List<AudioStream>): List<AudioStream> = streams
        .groupBy { listOf(it.label, it.language, it.channels, it.isSpatial) }.values
        .map { track -> track.minWith(compareBy<AudioStream> { codecPriority(it.codecs) }.thenByDescending(AudioStream::bitrate)) }
}

/** YouTube's loudness of a video, see src/renderer/helpers/player/loudnessNormalization.js. */
internal object Loudness {
    /**
     * YouTube reports how many decibels a video is louder than its playback
     * target. Like YouTube's player, this only turns loud videos down, because
     * raising quiet ones would clip without a limiter.
     */
    fun gain(loudnessDb: Double?): Float =
        if (loudnessDb != null && loudnessDb.isFinite() && loudnessDb > 0) Math.pow(10.0, -loudnessDb / 20).toFloat() else 1f

    /** The loudness of a track. yt-dlp can list formats that YouTube left out, which use another format's of their track. */
    fun ofFormat(byFormat: Map<String, Double>, formatId: String?): Double? =
        if (formatId == null) null else byFormat[formatId] ?: byFormat[formatId.replace(Regex("^\\d+-?"), "")]
}
