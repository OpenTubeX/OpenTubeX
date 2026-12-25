import { folders } from '../../../platform/folders'
import { computed } from 'vue'
import store from '../../../store/index'
import { ScreenshotButton } from '../player-components/ScreenshotButton'
import { showToast, writeFileWithPicker, copyToClipboard } from '../../../helpers/utils'
import { encodeJxl } from '../../../helpers/jxl-encoder'
import { playMedia } from './playMedia'
import { shakaControls, shakaOverflowMenu } from './usePlayerControls'

/**
 * Takes a screenshot of the video and copies or saves it.
 * @param {import('./playerContext').PlayerContext & {
 *   playbackState: import('./playbackState').PlaybackState,
 *   playerControls: import('./usePlayerControls').PlayerControls,
 *   timestampNotes: import('./useTimestampNotes').TimestampNotes,
 * }} options
 */
export function useScreenshots({ props, t, events, video, playbackState, playerControls, timestampNotes }) {
  /** @type {import('vue').ComputedRef<string>} */
  const screenshotMode = computed(() => {
    const mode = store.getters.getScreenshotMode
    return !process.env.IS_NATIVE && mode === 'default_folder' ? 'prompt_folder' : mode
  })

  async function takeScreenshot() {
    const video_ = video.value

    const width = video_.videoWidth
    const height = video_.videoHeight

    if (width <= 0) {
      return
    }

    // Need to set crossorigin="anonymous" for LegacyFormat on Invidious
    // https://developer.mozilla.org/en-US/docs/Web/HTML/CORS_enabled_image
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    try {
      context.drawImage(video_, 0, 0)
    } catch (error) {
      showToast({ message: t('Screenshot Error', { error: error.message }), icon: ['fas', 'circle-exclamation'] })
      return
    }

    // Navigator Clipboard API only supports PNG
    const format = screenshotMode.value === 'clipboard' ? 'png' : store.getters.getScreenshotFormat
    const mimeType = `image/${format === 'jpg' ? 'jpeg' : format}`
    // imageQuality is ignored for pngs, so it is still okay to pass the quality value
    const imageQuality = store.getters.getScreenshotQuality / 100

    const wasPlaying = !video_.paused
    const needsFilePicker = screenshotMode.value === 'prompt_folder' ||
      (process.env.IS_CAPACITOR && screenshotMode.value === 'default_folder' && !store.getters.getScreenshotFolderPath)
    const pauseForScreenshot = needsFilePicker || !process.env.IS_NATIVE
    if (pauseForScreenshot && wasPlaying) {
      playbackState.actionPausePending = true
      video_.pause()
    }

    try {
      /**
       * JPEG XL encoding takes seconds, so the save dialog calls this only
       * after it has used the click's user activation.
       * @returns {Promise<Blob>}
       */
      const encodeScreenshot = () => format === 'jxl'
        ? encodeJxl(context.getImageData(0, 0, width, height), store.getters.getScreenshotQuality)
        : new Promise((resolve, reject) => canvas.toBlob(
            blob => blob ? resolve(blob) : reject(new Error('Image encoding failed')),
            mimeType,
            imageQuality
          ))

      if (screenshotMode.value === 'clipboard') {
        await copyToClipboard(await encodeScreenshot(), { messageOnSuccess: t('Screenshot Clipboard Success'), messageOnError: t('Screenshot Clipboard Error') })
      } else if (screenshotMode.value === 'prompt_folder' || screenshotMode.value === 'default_folder') {
        let filename
        try {
          filename = await store.dispatch('parseScreenshotCustomFileName', {
            date: new Date(),
            playerTime: video_.currentTime,
            videoId: props.videoId || props.externalUrl
          })
        } catch (err) {
          console.error(`Parse failed: ${err.message}`)
          showToast({ message: t('Screenshot Error', { error: err.message }), icon: ['fas', 'circle-exclamation'] })
          canvas.remove()
          return
        }

        const filenameWithExtension = `${filename}.${format}`

        if (!process.env.IS_ELECTRON || screenshotMode.value === 'prompt_folder') {
          let directory
          if (process.env.IS_CAPACITOR && screenshotMode.value === 'default_folder') {
            directory = store.getters.getScreenshotFolderPath || await folders.choose('screenshotFolderPath')
            if (!directory) return
          }
          const saved = await writeFileWithPicker(
            filenameWithExtension,
            encodeScreenshot,
            format.toUpperCase(),
            mimeType,
            `.${format}`,
            'player-screenshots',
            'pictures',
            directory
          )

          if (saved) {
            showToast({ message: t('Screenshot Success'), icon: ['fas', 'file-image'] })
          }
        } else {
          const arrayBuffer = await (await encodeScreenshot()).arrayBuffer()

          if (await window.ftElectron.writeToDefaultFolder(filenameWithExtension, arrayBuffer)) {
            showToast({ message: t('Screenshot Success'), icon: ['fas', 'file-image'] })
          }
        }
      }
    } catch (error) {
      console.error(error)
      showToast({ message: t('Screenshot Error', { error }), icon: ['fas', 'circle-exclamation'] })
    } finally {
      canvas.remove()

      if (pauseForScreenshot && wasPlaying && !playbackState.automaticResumeCanceled) {
        // A note opened meanwhile resumes playback once it closes
        if (timestampNotes.timestampNote.value !== null) {
          timestampNotes.setResumeAfterTimestampNote(true)
        } else {
          playMedia(video_)
        }
      }
    }
  }

  function registerScreenshotButton() {
    events.addEventListener('takeScreenshot', () => {
      takeScreenshot()
    })

    /**
     * @implements {shaka.extern.IUIElement.Factory}
     */
    class ScreenshotButtonFactory {
      create(rootElement, controls) {
        return new ScreenshotButton(events, rootElement, controls)
      }
    }

    const screenshotButtonFactory = new ScreenshotButtonFactory()

    playerControls.registerOwnElement(shakaControls, 'ft_screenshot', screenshotButtonFactory)
    playerControls.registerOwnElement(shakaOverflowMenu, 'ft_screenshot', screenshotButtonFactory)
  }

  return { takeScreenshot, registerScreenshotButton }
}

/** @typedef {ReturnType<typeof useScreenshots>} Screenshots */
