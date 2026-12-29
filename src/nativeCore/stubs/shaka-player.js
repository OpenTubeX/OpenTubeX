// @ts-check
// Stands in for Shaka Player, as the app plays with Media3. Shared modules use
// its error codes to choose a recovery, and its cue classes to parse captions,
// so those are real. Everything else is an inert class.
import shaka from '../../tvos/stubs/shaka-player.js'

/** The codes the shared code tells apart, with Shaka's own numbers. */
export const ErrorCode = Object.freeze({
  BAD_HTTP_STATUS: 1001,
  HTTP_ERROR: 1002,
  TIMEOUT: 1003,
  MALFORMED_DATA_URI: 1004,
  VIDEO_ERROR: 3016,
  UNABLE_TO_GUESS_MANIFEST_TYPE: 4000,
  CONTENT_UNSUPPORTED_BY_BROWSER: 4032,
})

class CueRegion {
  id = ''
  viewportAnchorX = 0
  viewportAnchorY = 0
  regionAnchorX = 0
  regionAnchorY = 0
  width = 100
  height = 100
}

class Cue {
  /**
   * @param {number} startTime
   * @param {number} endTime
   * @param {string} payload
   */
  constructor(startTime, endTime, payload) {
    this.startTime = startTime
    this.endTime = endTime
    this.payload = payload
    this.region = new CueRegion()
    this.direction = Cue.direction.HORIZONTAL_LEFT_TO_RIGHT
    this.writingMode = Cue.writingMode.HORIZONTAL_TOP_TO_BOTTOM
    this.textAlign = Cue.textAlign.CENTER
    this.displayAlign = Cue.displayAlign.AFTER
    this.color = ''
    this.backgroundColor = ''
    this.textShadow = ''
    this.fontFamily = ''
    this.fontSize = ''
    this.fontWeight = Cue.fontWeight.NORMAL
    this.fontStyle = Cue.fontStyle.NORMAL
    /** @type {string[]} */
    this.textDecoration = []
    this.lineBreak = false
    /** @type {Cue[]} */
    this.nestedCues = []
  }

  static direction = Object.freeze({ HORIZONTAL_LEFT_TO_RIGHT: 'ltr', HORIZONTAL_RIGHT_TO_LEFT: 'rtl' })
  static writingMode = Object.freeze({
    HORIZONTAL_TOP_TO_BOTTOM: 'horizontal-tb',
    VERTICAL_LEFT_TO_RIGHT: 'vertical-lr',
    VERTICAL_RIGHT_TO_LEFT: 'vertical-rl',
  })

  static textAlign = Object.freeze({ LEFT: 'left', RIGHT: 'right', CENTER: 'center', START: 'start', END: 'end' })
  static displayAlign = Object.freeze({ BEFORE: 'before', CENTER: 'center', AFTER: 'after' })
  static fontWeight = Object.freeze({ NORMAL: 400, BOLD: 700 })
  static fontStyle = Object.freeze({ NORMAL: 'normal', ITALIC: 'italic' })
  static textDecoration = Object.freeze({ UNDERLINE: 'underline' })
}

shaka.util.Error.Code = ErrorCode
shaka.text.Cue = Cue
shaka.text.CueRegion = CueRegion

export default shaka
