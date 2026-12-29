package org.opentubex.app.player.engine.source

/** Picks among files with audio and video, see src/renderer/helpers/player/legacyFormats.js. */
internal object LegacyFormats {
    /** How long a format may keep the player waiting before it can be requested. */
    private const val MAX_AVAILABILITY_WAIT_MS = 15_000L

    /**
     * The width of portrait videos and the height of everything else. Some
     * extractors only report a height, so a missing width never makes a video
     * portrait.
     */
    fun resolution(formats: List<LegacyFormat>): (LegacyFormat) -> Int? {
        val first = formats.firstOrNull()
        val isPortrait = first?.width != null && first.height != null && first.height > first.width
        return { if (isPortrait) it.width ?: it.height else it.height ?: it.width }
    }

    /**
     * The format closest to a quality. These formats often end at 360p, so
     * the preferred quality can be missing, which leaves the highest one below it.
     */
    fun forQuality(formats: List<LegacyFormat>, quality: Int): LegacyFormat? {
        val resolution = resolution(formats)
        // A format of unknown size only counts when no format has one.
        val candidates = formats.filter { resolution(it) != null }.ifEmpty { formats }
        val ascending = compareBy<LegacyFormat>({ resolution(it) ?: 0 }, { it.bitrate ?: 0.0 })
        return candidates.firstOrNull { (resolution(it) ?: 0) == quality }
            ?: candidates.filter { (resolution(it) ?: 0) < quality }.sortedWith(ascending.reversed()).firstOrNull()
            ?: candidates.minWithOrNull(ascending)
    }

    /**
     * How long to wait until the server gives the format away. Null when that is
     * so far away that another format has to do.
     */
    fun availabilityWaitMs(format: LegacyFormat, nowMs: Long): Long? {
        val waitMs = ((format.availableAt ?: 0.0) * 1000).toLong() - nowMs / 1000 * 1000
        return if (waitMs > MAX_AVAILABILITY_WAIT_MS) null else maxOf(0, waitMs)
    }
}
