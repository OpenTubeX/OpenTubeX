import store from '../renderer/store/index'
import { getLocalSearchResults, getLocalVideoInfo, getLocalChannel } from '../renderer/helpers/api/local'

globalThis.OpenTubeXCore = {
  store,
  async search(query) {
    return await getLocalSearchResults(query, {}, false)
  },
  async videoInfo(id) {
    return await getLocalVideoInfo(id, { lateWatchNext: true })
  },
  async channel(id) {
    return await getLocalChannel(id)
  },
}
