// @ts-check
import store from '../store/index'
import { defaultUpdaterId, saveSettingsTogether } from '../store/modules/settings'
import { parseCustomDownloadTemplates, replaceAutomaticDownloadTemplateReferences } from './downloadTemplates'

/** @typedef {{ name: string, options: object }} CustomTemplate */

/**
 * @param {string} setting
 * @param {unknown} value
 */
async function save(setting, value) {
  if (await store.dispatch(defaultUpdaterId(setting), value) === false) throw new Error(`${setting} could not be saved`)
}

/**
 * @param {string} name the template to leave out
 * @param {CustomTemplate[]} added
 */
const saveTemplates = (name, ...added) => save('ytDlpDownloadTemplates', JSON.stringify([
  ...parseCustomDownloadTemplates(store.getters.getYtDlpDownloadTemplates).filter(template => template.name !== name),
  ...added,
]))

/**
 * Saves the templates when one gets another name or is gone, together with the
 * automatic download rules and the last choice that use it. Desktop windows
 * save them one by one, so the old template stays until nothing uses it, and a
 * failure in between leaves no rule without its template.
 * @param {string} name
 * @param {CustomTemplate | null} replacement
 */
async function replaceTemplate(name, replacement) {
  const from = `template:${name}`
  const to = replacement === null ? 'video:best' : `template:${replacement.name}`
  const moveRules = (/** @type {string} */ rules) => replaceAutomaticDownloadTemplateReferences(rules, from, to)
  // Authorized by the click, which can be too long ago once the templates are saved.
  const rulesUpdate = process.env.IS_ELECTRON
    ? { value: moveRules, authorizedWrite: window.ftElectron.prepareAutomaticDownloadRulesWrite() }
    : moveRules
  return saveSettingsTogether(store, ['ytDlpDownloadTemplates', 'ytDlpSelectedTemplate', 'ytDlpAutomaticDownloadRules'], async () => {
    if (replacement !== null) await saveTemplates(replacement.name, replacement)
    try {
      await save('ytDlpAutomaticDownloadRules', rulesUpdate)
    } catch (error) {
      // Its name would be taken when the user tries again.
      if (replacement !== null) await saveTemplates(replacement.name)
      throw error
    }
    if (store.getters.getYtDlpSelectedTemplate === from) await save('ytDlpSelectedTemplate', to)
    await saveTemplates(name)
  })
}

/** @param {() => Promise<unknown>} run */
async function succeeds(run) {
  try {
    return await run() !== false
  } catch (error) {
    console.error(error)
    return false
  }
}

/**
 * Saves a custom template, which replaces one with the same name.
 * @param {CustomTemplate} template
 * @param {string} [previousName] the name of the saved template that it was edited from
 * @returns {Promise<boolean>} whether it was saved
 */
export const saveDownloadTemplate = (template, previousName = template.name) => succeeds(() => (
  previousName === '' || previousName === template.name ? saveTemplates(template.name, template) : replaceTemplate(previousName, template)
))

/**
 * Deletes a custom template. What used it goes back to the default one.
 * @param {string} name
 * @returns {Promise<boolean>} whether it was deleted
 */
export const deleteDownloadTemplate = name => succeeds(() => replaceTemplate(name, null))
