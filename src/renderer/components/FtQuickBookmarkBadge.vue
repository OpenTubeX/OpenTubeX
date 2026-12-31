<template>
  <span
    class="quickBookmarkBadge"
    role="img"
    :aria-label="store.getters.getQuickBookmarkPlaylist?.playlistName"
  >
    <FtIcon :icon="store.getters.getQuickBookmarkSavedIcon" />
  </span>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'

import store from '../store/index'
</script>

<style scoped lang="scss">
@use '../scss-partials/thumbnail-badge';

// Tells that a video is in the quick bookmark playlist where its thumbnail has
// no button that shows it. Its parent places it on the thumbnail.
.quickBookmarkBadge {
  @include thumbnail-badge.badge;

  white-space: nowrap;
  user-select: none;
}
</style>
