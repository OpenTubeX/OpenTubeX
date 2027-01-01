// @ts-check
// Downloads: their list, the prompt that starts them, and those that other apps and tools saved.
import store from '../../renderer/store/index'
import { shallowReactive } from 'vue'
import { formatDate } from '../../renderer/helpers/dateFormat.js'
import { describeLocalTwitchVod, readLocalChat, readLocalMedia } from '../../renderer/helpers/localTwitchVod'
import { createDownloadImport } from '../../renderer/helpers/downloadImport'
import { removeDownloads } from '../../renderer/helpers/downloadRemoval'
import { ytDlp } from '../../renderer/helpers/ytDlp'
import { isYtDlpMediaUrl } from '../../ytDlpMediaUrl.js'
import { registerMenu } from '../actions/menus.js'
import { showError, showToast } from '../actions/toasts.js'
import { downloadDetails } from '../format/downloads.js'
import { locale, t } from '../format/text.js'
import { createDownloadPrompt } from '../pages/downloadPrompt.js'
import { clearDownloads, createDownloadsPage, findDownload, playDownload, refreshDownloads, retryDownload } from '../pages/downloadsPage.js'
import { definePage } from '../pages/registry.js'
import { pageOf } from './playlists.js'

const downloads = definePage({ name: 'downloads', keepIdle: false, identity: () => null, create: createDownloadsPage })

// Its sheet closes it. Until then, it keeps what the user chose while the app is out of view.
const prompt = definePage({
  name: 'downloadPrompt',
  identity: input => [input.videoId, input.externalUrl, input.playlistId, input.playlistKey],
  /** @param {any} input */
  create: ({ playlistPage, page: _page, ...target }, page) => createDownloadPrompt(target, page, playlistPage ? pageOf({ page: playlistPage }).downloadVideos : null),
})

/**
 * Adds a Twitch recording that the user saved with another tool, together with
 * its chat. The app is out of view while the user picks the files.
 */
const localVod = definePage({
  name: 'localVod',
  identity: () => null,
  create() {
    /** @typedef {{ file: any, info: any, failed: boolean }} Picked */
    const files = shallowReactive({
      media: /** @type {Picked} */ ({ file: null, info: null, failed: false }),
      chat: /** @type {Picked} */ ({ file: null, info: null, failed: false }),
      pending: 0,
    })
    /** Whether the chat came with the video, so that it goes with it too. */
    let chatIsCompanion = false

    /** @param {'media' | 'chat'} kind @param {any} file */
    async function read(kind, file) {
      files[kind] = { file, info: null, failed: false }
      try {
        files[kind] = { file, info: await (kind === 'media' ? readLocalMedia(file) : readLocalChat(file)), failed: false }
      } catch (error) {
        console.warn('Could not read the picked file', error)
        files[kind] = { file, info: null, failed: true }
      }
    }

    return {
      state() {
        const { info } = files.chat
        const isReady = files.media.info !== null && info !== null
        return {
          media: { label: t('Downloads.Saved Twitch VOD.Video File'), name: files.media.file?.name ?? null, error: files.media.failed ? t('Downloads.Saved Twitch VOD.Invalid Video') : null },
          chat: { label: t('Downloads.Saved Twitch VOD.Chat File'), name: files.chat.file?.name ?? null, error: files.chat.failed ? t('Downloads.Saved Twitch VOD.Invalid Chat') : null },
          summary: info === null
            ? null
            : [info.title, info.channelName, info.createdAt === null ? null : formatDate(new Date(info.createdAt), locale(), store.getters.getDateFormat, { dateStyle: 'medium' })].filter(Boolean).join(' • '),
          busy: files.pending > 0,
          canAdd: files.pending === 0 && isReady,
        }
      },
      /** @param {'media' | 'chat'} kind */
      async choose(kind) {
        files.pending++
        try {
          const file = /** @type {any} */ (await ytDlp.chooseLocalTwitchVodFile(kind))
          if (!file) return
          if (kind === 'chat') {
            chatIsCompanion = false
            await read('chat', file)
            return
          }
          if (chatIsCompanion) files.chat = { file: null, info: null, failed: false }
          chatIsCompanion = Boolean(file.chat) && files.chat.file === null
          await Promise.all([read('media', file), chatIsCompanion ? read('chat', file.chat) : null])
        } catch (error) {
          console.error('Could not open the picked file', error)
          showError(t('Downloads.File Not Found'))
        } finally {
          files.pending--
        }
      },
      /** @returns {Promise<boolean>} whether it is in the list now */
      async add() {
        const { media, chat } = files
        if (files.pending > 0 || media.info === null || chat.info === null) return false
        files.pending++
        try {
          const vod = describeLocalTwitchVod({ media: media.file, mediaInfo: media.info, chat: chat.file, video: chat.info })
          const result = /** @type {any} */ (await ytDlp.addLocalTwitchVod(vod))
          if (!result || !('id' in result)) throw new Error(result?.error)
          showToast({ message: t('Downloads.Saved Twitch VOD.Added', { title: vod.title }), icon: ['fas', 'download'] })
          refreshDownloads().catch((/** @type {unknown} */ error) => console.warn('Could not refresh the downloads', error))
          return true
        } catch (error) {
          console.error('Could not add the Twitch recording', error)
          showError(t('Downloads.File Not Found'))
          return false
        } finally {
          files.pending--
        }
      },
    }
  },
})

/** Adds the downloads of Seal and YTDLnis from their exports. */
const appImport = definePage({
  name: 'downloadImport',
  identity: () => null,
  create() {
    const importer = createDownloadImport(/** @type {any} */ (t))
    return { ...importer, state: importer.view }
  },
})

/** @typedef {{ page: string }} PageInput */
/** @typedef {{ id: number }} Download */

/** @param {Download} input @param {(download: any) => unknown} run */
const withDownload = ({ id }, run) => {
  const download = findDownload(id)
  return download ? run(download) : null
}

export const downloadSlices = {
  /** Input: `{ page }` */
  'downloads.page': downloads.slice,
  /** Input: `{ page, ...DownloadTarget, playlistPage? }`, where the last is the page of the playlist whose videos can be chosen */
  'downloads.prompt': prompt.slice,
  'downloads.localVod': localVod.slice,
  'downloads.import': appImport.slice,
  /** @param {Download} input */
  'downloads.details': input => withDownload(input, downloadDetails),
}

export const downloadsApi = {
  /** @param {PageInput & { query?: string, format?: string, period?: string, sort?: string }} input */
  'downloads.setFilter': input => downloads.get(input).setFilter(input),
  /** @param {PageInput & { action: 'pause-all' | 'resume-all' | 'retry-all' | 'clear' }} input */
  'downloads.bulk': input => downloads.get(input).bulk(input.action),
  /** Plays the finished downloads as they are filtered and sorted. @param {PageInput} input */
  'downloads.playAll': input => downloads.get(input).playAll(),
  /** @param {PageInput & Download} input */
  'downloads.menu': input => {
    const menu = downloads.get(input).menu(input.id)
    return menu && registerMenu(menu)
  },
  /** @param {PageInput & Download & { direction: 'left' | 'right' }} input */
  'downloads.swipe': input => {
    const item = downloads.get(input).swipe(input.id, input.direction)
    if (!item) return null
    const menu = registerMenu({ title: '', actions: [(item)], items: [] })
    return { menu: menu.id, item: menu.actions[0] }
  },
  /** Does what the button of a row says. @param {Download & { action: 'pause' | 'resume' | 'stop' | 'play' | 'retry' }} input */
  'downloads.run': input => withDownload(input, async download => {
    if (input.action === 'play') return await playDownload(download)
    if (input.action === 'retry') await retryDownload(download)
    else await ytDlp.ytDlpControlDownload(download.id, input.action)
    return null
  }),
  /** Starts or ends selecting finished downloads. @param {PageInput & { selecting: boolean }} input */
  'downloads.setSelecting': input => downloads.get(input).setSelecting(input.selecting),
  /** @param {PageInput & Download} input */
  'downloads.toggleSelected': input => downloads.get(input).toggleSelected(input.id),
  /** Selects every shown download, or none of them when all are selected. @param {PageInput} input */
  'downloads.toggleAllSelected': input => downloads.get(input).toggleAllSelected(),
  /** @param {PageInput & { action: 'playlist' | 'queue' | 'clear' | 'remove' }} input */
  'downloads.runSelected': input => downloads.get(input).runSelected(input.action),
  /** Deletes the files of downloads, once the user confirmed it. @param {{ ids: number[] }} input */
  'downloads.remove': async ({ ids }) => {
    const error = await removeDownloads(ids, true, t)
    if (error !== null) showError(error)
  },
  /** Takes downloads off the list, once the user confirmed it. @param {{ ids: number[] }} input */
  'downloads.clear': ({ ids }) => clearDownloads(ids),
  /** The lines of yt-dlp, null when none were kept. @param {Download} input */
  'downloads.log': ({ id }) => ytDlp.ytDlpGetDownloadLog(id),
  /** Whether an address can be downloaded, as the field for it says. @param {{ url: string }} input */
  'downloads.checkUrl': ({ url }) => isYtDlpMediaUrl(url.trim()),

  /** @param {PageInput & { value: string }} input */
  'downloads.prompt.selectTemplate': input => prompt.get(input).selectTemplate(input.value),
  /** @param {PageInput & { option: string, value: any }} input */
  'downloads.prompt.set': input => prompt.get(input).set(input.option, input.value),
  /** @param {PageInput} input */
  'downloads.prompt.retryLookup': input => prompt.get(input).retryLookup(),
  /** @param {PageInput & { languages: string[] }} input */
  'downloads.prompt.setAudio': input => prompt.get(input).setAudioLanguages(input.languages),
  /** @param {PageInput & { languages: string[] }} input */
  'downloads.prompt.setSubtitles': input => prompt.get(input).setSubtitles(input.languages),
  /** @param {PageInput & { name: string }} input */
  'downloads.prompt.saveTemplate': input => prompt.get(input).saveTemplate(input.name),
  /** @param {PageInput} input */
  'downloads.prompt.deleteTemplate': input => prompt.get(input).deleteTemplate(),
  /** @param {PageInput} input */
  'downloads.prompt.loadVideos': input => prompt.get(input).selectVideos(),
  /** @param {PageInput & { positions: number[] | 'all' | 'none' }} input */
  'downloads.prompt.toggleVideos': input => prompt.get(input).toggleVideos(input.positions),
  /** @param {PageInput & { positions: number[] | 'all' | 'none' }} input */
  'downloads.prompt.toggleChapters': input => prompt.get(input).toggleChapters(input.positions),
  /** Lets the user pick the folder with the system's picker. @param {PageInput} input */
  'downloads.prompt.chooseFolder': input => prompt.get(input).chooseFolder(),
  /** @param {PageInput} input */
  'downloads.prompt.start': input => prompt.get(input).start(),
  /** @param {PageInput} input */
  'downloads.prompt.cancel': input => prompt.get(input).cancel(),
  /** @param {PageInput} input */
  'downloads.prompt.stop': input => prompt.get(input).stop(),

  /** @param {PageInput & { kind: 'media' | 'chat' }} input */
  'downloads.localVod.choose': input => localVod.get(input).choose(input.kind),
  /** @param {PageInput} input */
  'downloads.localVod.add': input => localVod.get(input).add(),

  /** @param {PageInput} input */
  'downloads.import.chooseBackup': input => appImport.get(input).chooseBackup(),
  /** @param {PageInput} input */
  'downloads.import.chooseFolder': input => appImport.get(input).chooseFolder(),
  /** Resolves to whether the downloads are in the list now. @param {PageInput} input */
  'downloads.import.run': input => appImport.get(input).import(),
}
