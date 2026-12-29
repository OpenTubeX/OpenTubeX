/**
 * Whether one of the texts, such as a title and its channel's name, contains
 * forbidden text of the block list
 * @param {(string | undefined | null)[]} texts
 * @param {string[]} forbiddenTitles in lowercase
 */
export function containsForbiddenText(texts, forbiddenTitles) {
  if (forbiddenTitles.length === 0) return false
  return texts.some(text => {
    const lowerCaseText = text?.toLowerCase()
    return lowerCaseText != null && forbiddenTitles.some(forbidden => lowerCaseText.includes(forbidden))
  })
}
