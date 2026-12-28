// @ts-check
import i18n from '../../renderer/i18n/index'
import { translateSponsorBlockCategory } from '../../renderer/helpers/player/utils'

/** The badge of a video that SponsorBlock labels as a whole. @param {any} category */
export function getSponsorBlockVideoLabelText(category) {
  if (!category) return null
  return /** @type {any} */ (i18n.global.t)('Video.Player.SponsorBlock.FullVideoLabel', { segmentCategory: translateSponsorBlockCategory(category) })
}
