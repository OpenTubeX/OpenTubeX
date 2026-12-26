<template>
  <span
    v-if="loading"
    v-bind="parentScope"
    class="tabLoadingDot"
    aria-hidden="true"
  />
  <FtRetryImage
    v-else-if="avatarUrl"
    v-bind="parentScope"
    class="tabAvatar"
    :src="avatarUrl"
    :subject="getTabAvatarSubject(tab)"
    :fallback-icon="pageIcon || DEFAULT_ICON"
    alt=""
    draggable="false"
    :loading="lazy ? 'lazy' : undefined"
    @error="failedAvatarUrl = avatarUrl"
  />
  <FtIcon
    v-else-if="icon"
    v-bind="parentScope"
    class="tabPageIcon"
    :icon="icon"
    aria-hidden="true"
  />
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, getCurrentInstance, ref, watch } from 'vue'

import { getTabAvatarSubject, getTabAvatarUrl, getTabPageIcon } from '../../tabs/tabPreview'
import FtRetryImage from '../FtRetryImage.vue'

/**
 * A tab's identity: its loading dot, then the avatar of its channel or site,
 * then the icon of its page. An avatar that fails to load gives way to the
 * page icon.
 */
defineOptions({ inheritAttrs: false })

const DEFAULT_ICON = ['fas', 'display']

const props = defineProps({
  /** A tab, closed tab, or synced tab preview with a `route` */
  tab: { type: Object, required: true },
  loading: { type: Boolean, default: false },
  avatar: { type: Boolean, default: true },
  /** Shown when the page has no icon of its own; null shows nothing instead */
  fallbackIcon: { type: [Array, null], default: () => ['fas', 'display'] },
  lazy: { type: Boolean, default: false },
})

// The avatar sits inside FtRetryImage's fragment, which the caller's scoped
// styles would not reach otherwise.
const parentScopeId = getCurrentInstance().vnode.scopeId
const parentScope = parentScopeId ? { [parentScopeId]: '' } : {}

const failedAvatarUrl = ref(null)
const sourceAvatarUrl = computed(() => props.avatar ? getTabAvatarUrl(props.tab) : null)
// Lists keep the icon of a tab that navigates, so its next avatar, or a
// return to one that failed for a moment, gets another try.
watch(sourceAvatarUrl, () => {
  failedAvatarUrl.value = null
})
const avatarUrl = computed(() => (
  sourceAvatarUrl.value !== failedAvatarUrl.value ? sourceAvatarUrl.value : null
))
const pageIcon = computed(() => getTabPageIcon(props.tab))
const icon = computed(() => pageIcon.value || props.fallbackIcon)
</script>

<style scoped src="./TabLoadingDot.css" />
