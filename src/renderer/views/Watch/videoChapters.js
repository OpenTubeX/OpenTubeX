import { formatDurationAsTimestamp } from '../../helpers/utils'
import { sponsorBlockSkipSegments } from '../../helpers/sponsorblock'

/** Chapters that SponsorBlock users wrote, for videos without their own, and the last steps for every chapter list. */
export const videoChaptersMethods = {
  finalizeChapters: function (chapters, videoLengthSeconds) {
    this.addChaptersEndSeconds(chapters, videoLengthSeconds)

    // prevent vue from adding reactivity which isn't needed
    // as the chapter objects are read-only after this anyway
    // the chapters are checked for every timeupdate event that the player emits
    // this should lessen the performance and memory impact of the chapters
    chapters.forEach(Object.freeze)
  },

  /**
   * @param {number} videoLengthSeconds
   * @returns {Promise<{title: string, timestamp: string, startSeconds: number, endSeconds: number}[]>}
   */
  async getSponsorBlockCommunityChapters(videoLengthSeconds) {
    if (!this.useSponsorBlock || this.isLive || this.isPostLiveDvr || !Number.isFinite(videoLengthSeconds) || videoLengthSeconds <= 0) {
      return []
    }

    try {
      const sponsorBlockChapters = await sponsorBlockSkipSegments(this.videoId, ['chapter'], ['chapter'])

      if (sponsorBlockChapters.length === 0) {
        return []
      }

      const chapters = sponsorBlockChapters
        .filter(({ description, segment }) => {
          return description.trim() !== '' &&
            Array.isArray(segment) &&
            segment.length === 2 &&
            Number.isFinite(segment[0]) &&
            Number.isFinite(segment[1]) &&
            segment[0] >= 0 &&
            segment[1] > segment[0]
        })
        .map(({ description, segment: [startSeconds, endSeconds] }) => {
          return {
            title: description.trim(),
            timestamp: formatDurationAsTimestamp(Math.round(startSeconds)),
            startSeconds,
            endSeconds
          }
        })
        .sort((chapterA, chapterB) => chapterA.startSeconds - chapterB.startSeconds)

      /** @type {{title: string, timestamp: string, startSeconds: number, endSeconds: number}[]} */
      const deduplicatedChapters = []

      for (const chapter of chapters) {
        if (chapter.startSeconds >= videoLengthSeconds) {
          continue
        }

        if (deduplicatedChapters.length > 0 && deduplicatedChapters.at(-1).startSeconds === chapter.startSeconds) {
          deduplicatedChapters.pop()
        }

        deduplicatedChapters.push(chapter)
      }

      if (deduplicatedChapters.length === 0) {
        return []
      }

      for (let i = 0; i < deduplicatedChapters.length - 1; i++) {
        deduplicatedChapters[i].endSeconds = deduplicatedChapters[i + 1].startSeconds
      }

      const lastChapter = deduplicatedChapters.at(-1)
      lastChapter.endSeconds = Math.min(videoLengthSeconds, Math.max(lastChapter.endSeconds, lastChapter.startSeconds))

      deduplicatedChapters.forEach(Object.freeze)

      return deduplicatedChapters
    } catch (error) {
      console.error('failed to fetch SponsorBlock community chapters', this.videoId, error)
      return []
    }
  },
}
