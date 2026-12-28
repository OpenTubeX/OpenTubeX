// @ts-check
/**
 * An icon as the interface names it: a name of the icon registry, `emoji:` with
 * an emoji, or `image:` with the address of an image. Logos of services keep
 * their prefix, as in `fab:youtube`, since some have a plain icon too. The
 * registry has the filled bookmark under the name of the outlined one, so it
 * gets its own.
 * @param {any} icon an `FtIcon` icon
 * @returns {string | undefined}
 */
export function iconName(icon) {
  if (icon == null || icon === '') return undefined
  if (typeof icon === 'string') return /^(?:https?:|data:|blob:)/.test(icon) ? `image:${icon}` : icon
  if (Array.isArray(icon)) {
    const [prefix, name] = icon
    if (prefix === 'fab') return `fab:${name}`
    return prefix === 'fas' && name === 'bookmark' ? 'bookmark-filled' : name
  }
  if (icon.type === 'icon') return icon.value
  return typeof icon.value === 'string' ? `${icon.type}:${icon.value}` : undefined
}
