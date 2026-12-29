// @ts-check
// The channels of the YouTube account, for places outside of the settings,
// such as the field that writes a comment.
import { useYouTubeProfileSwitch } from '../../renderer/composables/useYouTubeProfileSwitch'
import { getSelectedYouTubeProfile } from '../../renderer/helpers/youtube-account-state'
import store from '../../renderer/store/index'

const { switching, switchProfile } = useYouTubeProfileSwitch()

/** @returns {any[]} */
const profiles = () => store.getters.getYouTubeAccount?.profiles ?? []

/** Uses another channel of the account. @param {string | null} pageId null for the account's own channel */
export async function selectYouTubeChannel(pageId) {
  const profile = profiles().find(candidate => (candidate.pageId ?? null) === pageId)
  if (profile && profile !== getSelectedYouTubeProfile(store.getters.getYouTubeAccount)) await switchProfile(profile)
}

export const accountSlices = {
  'accounts.youTube': () => {
    const selected = getSelectedYouTubeProfile(store.getters.getYouTubeAccount)
    return {
      channels: profiles().map(profile => ({
        pageId: profile.pageId ?? null,
        name: profile.name,
        handle: profile.handle ?? null,
        avatar: profile.thumbnail ?? null,
        selected: profile === selected,
      })),
      switching: switching.value,
    }
  },
}

export const accountsApi = {
  /** @param {{ pageId: string | null }} input */
  'accounts.youTube.selectChannel': ({ pageId }) => selectYouTubeChannel(pageId),
}
