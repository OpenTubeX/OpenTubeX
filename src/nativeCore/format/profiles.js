// @ts-check
import { getProfileTextColor } from '../../renderer/helpers/colors'
import { translateProfileName } from '../../renderer/helpers/profileSwitching'
import { getFirstCharacter } from '../../renderer/helpers/strings'
import { iconName } from './icons.js'
import { locale, t } from './text.js'

/**
 * A profile as lists and buttons show it. Without an icon it shows its initial.
 * The colors can name one of the theme, such as `var(--primary-color)`.
 * @param {any} profile
 */
export function profileChip(profile) {
  return {
    id: profile._id,
    name: translateProfileName(profile, t),
    icon: profile.icon && profile.icon.type !== 'initial' ? iconName(profile.icon) : undefined,
    initial: profile.name ? getFirstCharacter(profile.name, locale()) : '',
    background: profile.bgColor,
    foreground: getProfileTextColor(profile),
  }
}
