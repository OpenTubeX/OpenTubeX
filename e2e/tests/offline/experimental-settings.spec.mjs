import { test, expect, goToSettingsSection } from '../../helpers/app.mjs'

test('canceling experimental restart prompts restores both running settings', async ({ page }) => {
  const settings = await goToSettingsSection(page, 'experimental')
  const labels = ['Disable hardware acceleration', 'Replace HTTP cache']

  for (const label of labels) {
    const checkbox = settings.getByRole('checkbox', { name: new RegExp(label, 'i') })
    await expect(checkbox).toBeEnabled()
    await expect(checkbox).not.toBeChecked()
    await settings.locator('label.switch-label').filter({ hasText: new RegExp(label, 'i') }).click()

    const prompt = page.getByRole('dialog', { name: 'Restart required', exact: true })
    await expect(prompt).toHaveAccessibleDescription(/restart/i)
    await prompt.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(prompt).toBeHidden()
    await expect(checkbox).not.toBeChecked()
  }

  expect(await page.evaluate(async () => Promise.all([
    window.ftElectron.getDisableHardwareAcceleration(),
    window.ftElectron.getReplaceHttpCache()
  ]))).toEqual([false, false])
})
