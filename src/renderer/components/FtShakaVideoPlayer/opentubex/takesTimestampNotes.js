import { getLocalFileId } from '../../../../localFiles.js'
import store from '../../../store/index'

/**
 * Whether moments of the media can be saved. Notes link to them, also from
 * other devices, while live streams move on and local files have no link.
 * @param {{ externalUrl: string }} props
 * @param {import('vue').Ref<boolean>} isLive
 */
export function takesTimestampNotes(props, isLive) {
  return store.getters.getEnableTimestampNotes && !isLive.value && getLocalFileId(props.externalUrl) === null
}
