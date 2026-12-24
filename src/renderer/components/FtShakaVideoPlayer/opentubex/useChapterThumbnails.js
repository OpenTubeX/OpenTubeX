import { ref, watch } from 'vue'

/**
 * @param {string} url
 * @returns {Promise<{ width: number, height: number } | null>}
 */
function loadImageDimensions(url) {
  return new Promise(resolve => {
    const image = new Image()

    image.addEventListener('load', () => {
      resolve({ width: image.naturalWidth, height: image.naturalHeight })
    }, { once: true })
    image.addEventListener('error', () => resolve(null), { once: true })
    image.src = url
  })
}

/**
 * Loads the thumbnails of the chapters from the video's storyboard once a chapter list opens.
 * @param {import('./playerContext').PlayerContext & {
 *   chaptersOverlay: import('./useChaptersOverlay').ChaptersOverlay,
 * }} options
 */
export function useChapterThumbnails({ props, emit, hasLoaded, getPlayer, chaptersOverlay }) {
  const chapterThumbnails = ref([])

  // Chapter thumbnails download storyboard sheets, so they are only loaded
  // once a chapter list has been opened for the current video.
  let chapterThumbnailsWanted = false

  watch(() => chaptersOverlay.showChaptersOverlay.value || props.sidebarChaptersOpen, (open) => {
    if (!open || chapterThumbnailsWanted) return
    chapterThumbnailsWanted = true
    if (hasLoaded.value) {
      loadChapterThumbnails()
    }
  })

  watch(chapterThumbnails, (thumbnails) => {
    emit('chapter-thumbnails-change', thumbnails)
  })

  let chapterThumbnailLoadGeneration = 0
  async function loadChapterThumbnails() {
    const loadGeneration = ++chapterThumbnailLoadGeneration
    chapterThumbnails.value = []

    if (!chapterThumbnailsWanted) {
      return
    }

    const activePlayer = getPlayer()
    const videoId = props.videoId

    if (!activePlayer || activePlayer.getImageTracks().length === 0) {
      return
    }

    const imageDimensions = new Map()
    const thumbnails = await Promise.all(props.chapters.map(async chapter => {
      if (chapter.thumbnail?.url) {
        return null
      }

      try {
        const thumbnail = await activePlayer.getThumbnails(null, chapter.startSeconds)
        const uri = thumbnail?.uris[0]

        if (!thumbnail || !uri || thumbnail.codecs === 'mjpg' || uri.startsWith('offline:')) {
          return null
        }

        const result = {
          url: uri.split('#xywh=')[0],
          width: thumbnail.width,
          height: thumbnail.height,
          imageWidth: thumbnail.imageWidth,
          imageHeight: thumbnail.imageHeight,
          positionX: thumbnail.positionX,
          positionY: thumbnail.positionY,
          sprite: thumbnail.sprite ||
            thumbnail.imageWidth > thumbnail.width ||
            thumbnail.imageHeight > thumbnail.height
        }

        if (result.sprite && (!result.imageWidth || !result.imageHeight)) {
          if (!imageDimensions.has(result.url)) {
            imageDimensions.set(result.url, loadImageDimensions(result.url))
          }

          const dimensions = await imageDimensions.get(result.url)

          if (!dimensions) {
            return null
          }

          result.imageWidth = dimensions.width
          result.imageHeight = dimensions.height
        }

        return result
      } catch {
        return null
      }
    }))

    if (loadGeneration === chapterThumbnailLoadGeneration && getPlayer() === activePlayer && props.videoId === videoId) {
      chapterThumbnails.value = thumbnails
    }
  }

  return {
    chapterThumbnails,
    setChapterThumbnailsWanted: value => { chapterThumbnailsWanted = value },
    getChapterThumbnailLoadGeneration: () => chapterThumbnailLoadGeneration,
    setChapterThumbnailLoadGeneration: value => { chapterThumbnailLoadGeneration = value },
    loadChapterThumbnails,
  }
}

/** @typedef {ReturnType<typeof useChapterThumbnails>} ChapterThumbnails */
