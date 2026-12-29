import { Clipboard } from '@capawesome/capacitor-clipboard'
import { blobToDataUrl } from '../helpers/fileData'

/**
 * The system clipboard. `copyToClipboard` in helpers/utils.js adds the toasts.
 * @typedef {object} ClipboardPlatform
 * @property {() => boolean} isAvailable whether the app may use the clipboard,
 *   which browsers allow only on secure pages
 * @property {(text: string) => Promise<void>} writeText
 * @property {(image: Blob) => Promise<void>} writeImage
 * @property {() => Promise<string>} readText the clipboard's text, or `''` when it holds no text
 */

/** @type {ClipboardPlatform} */
const browser = {
  isAvailable: () => navigator.clipboard !== undefined && window.isSecureContext,
  writeText: text => navigator.clipboard.writeText(text),
  writeImage: image => navigator.clipboard.write([new ClipboardItem({ [image.type]: image })]),
  readText: () => navigator.clipboard.readText(),
}

/** @type {ClipboardPlatform} */
const electron = {
  ...browser,
  readText: () => window.ftElectron.readClipboard(),
}

/** @type {ClipboardPlatform} */
const capacitor = {
  isAvailable: () => true,
  // The native bridge serializes options as JSON, which turns non-string values such as errors into {}
  writeText: text => Clipboard.write({ text: String(text), label: 'OpenTubeX' }),
  writeImage: async image => Clipboard.write({ image: await blobToDataUrl(image), label: 'OpenTubeX' }),
  async readText() {
    try {
      const { type, value } = await Clipboard.read()
      if (type === 'HTML') {
        const template = document.createElement('template')
        template.innerHTML = value
        return template.content.textContent ?? ''
      }
      return type === 'TEXT' || type === 'URL' ? value : ''
    } catch (error) {
      if (error.code === 'EMPTY_CLIPBOARD') return ''
      throw error
    }
  },
}

export const clipboard = process.env.IS_CAPACITOR ? capacitor : process.env.IS_ELECTRON ? electron : browser
