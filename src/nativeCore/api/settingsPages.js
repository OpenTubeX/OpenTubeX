// @ts-check
// Everything that the settings pages ask for, loaded together when one opens.
import { settingAccountsApi, settingAccountSlices } from './settingsAccounts.js'
import { settingAppearanceApi, settingAppearanceSlices } from './settingsAppearance.js'
import { settingBackendsApi, settingBackendSlices } from './settingsBackends.js'
import { settingDataApi } from './settingsData.js'
import { settingDownloadsApi, settingDownloadSlices } from './settingsDownloads.js'
import { settingFeedsApi, settingFeedSlices } from './settingsFeeds.js'
import { settingFilesApi } from './settingsFiles.js'
import { settingLayoutApi, settingLayoutSlices } from './settingsLayout.js'
import { settingListsApi, settingListSlices } from './settingsLists.js'
import { settingPairingApi, settingPairingSlices } from './settingsPairing.js'
import { settingPlaybackApi, settingPlaybackSlices } from './settingsPlayback.js'
import { settingPresetsApi, settingPresetSlices } from './settingsPresets.js'
import { settingRowsApi, settingRowSlices } from './settingsRows.js'
import { settingShortcutsApi, settingShortcutSlices } from './settingsShortcuts.js'
import { settingStorageApi } from './settingsStorage.js'
import { settingSyncApi, settingSyncSlices } from './settingsSync.js'
import { settingSyncActivityApi, settingSyncActivitySlices } from './settingsSyncActivity.js'
import { settingSyncDevicesApi, settingSyncDeviceSlices } from './settingsSyncDevices.js'
import { settingToolsApi, settingToolSlices } from './settingsTools.js'

/** @type {Record<string, (input: any, context: { signal: AbortSignal }) => unknown>} */
export const api = {
  ...settingAccountsApi,
  ...settingAppearanceApi,
  ...settingBackendsApi,
  ...settingDataApi,
  ...settingDownloadsApi,
  ...settingFeedsApi,
  ...settingFilesApi,
  ...settingLayoutApi,
  ...settingListsApi,
  ...settingPairingApi,
  ...settingPlaybackApi,
  ...settingPresetsApi,
  ...settingRowsApi,
  ...settingShortcutsApi,
  ...settingStorageApi,
  ...settingSyncApi,
  ...settingSyncActivityApi,
  ...settingSyncDevicesApi,
  ...settingToolsApi,
}

/** @type {Record<string, (input: any) => unknown>} */
export const slices = {
  ...settingAccountSlices,
  ...settingAppearanceSlices,
  ...settingBackendSlices,
  ...settingDownloadSlices,
  ...settingFeedSlices,
  ...settingLayoutSlices,
  ...settingListSlices,
  ...settingPairingSlices,
  ...settingPlaybackSlices,
  ...settingPresetSlices,
  ...settingRowSlices,
  ...settingShortcutSlices,
  ...settingSyncSlices,
  ...settingSyncActivitySlices,
  ...settingSyncDeviceSlices,
  ...settingToolSlices,
}
