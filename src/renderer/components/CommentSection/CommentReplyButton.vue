<template>
  <div
    class="commentReplyContinuation"
    :class="{ commentReplyRootToggle: rootToggle }"
  >
    <button
      type="button"
      class="commentReplyContinuationButton"
      :disabled="loading"
      v-bind="$attrs"
    >
      <FtLoader
        v-if="loading"
        inline
        size="18px"
        :label="$t('Comments.Getting comment replies, please wait')"
        :tab-loading-indicator="false"
      />
      <template v-else>
        <slot>
          <span>{{ $t("Comments.Show More Replies") }}</span>
        </slot>
        <FtIcon
          :icon="['fas', icon]"
          aria-hidden="true"
        />
      </template>
    </button>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'

import FtLoader from '../FtLoader/FtLoader.vue'

// Attributes and listeners go to the button.
defineOptions({ inheritAttrs: false })

defineProps({
  loading: {
    type: Boolean,
    default: false
  },
  icon: {
    type: String,
    default: 'angle-down'
  },
  /** Whether it shows the replies of a collapsed top-level comment */
  rootToggle: {
    type: Boolean,
    default: false
  }
})
</script>

<style scoped>
.commentReplyContinuation {
  position: relative;
  padding-block: 8px;
  padding-inline-start: 30px;
}

.commentReplyContinuation::before {
  content: '';
  position: absolute;
  inset-block-start: 0;
  inset-inline-start: 0;
  inline-size: 15px;
  block-size: 26px;
  border-block-end: 1px solid var(--comment-parent-thread-line-color, var(--comment-thread-line-color));
  border-inline-start: 1px solid var(--comment-parent-thread-line-color, var(--comment-thread-line-color));
  border-end-start-radius: var(--shape-corner-medium);
  pointer-events: none;
}

.commentReplyRootToggle {
  clear: both;
  padding-inline-start: 60px;
}

.commentReplyRootToggle::before {
  inset-inline-start: 30px;
}

.commentReplyContinuationButton {
  display: inline-flex;
  min-block-size: 40px;
  align-items: center;
  gap: 12px;
  padding-block: 8px;
  padding-inline: 16px;
  color: var(--title-color);
  background-color: transparent;
  border: 0;

  /* Half the minimum height rather than full, so the press morph is smooth. */
  border-radius: calc(20px * var(--ui-roundness));
  cursor: pointer;
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  transition: background-color var(--motion-fast-effects), border-radius var(--motion-fast-spatial);
}

.commentReplyContinuationButton:hover,
.commentReplyContinuationButton:focus-visible {
  color: var(--side-nav-hover-text-color);
  background-color: var(--side-nav-hover-color);
}

.commentReplyContinuationButton:disabled {
  cursor: not-allowed;
}

.commentReplyContinuationButton:disabled:hover {
  color: var(--title-color);
  background-color: transparent;
}

.commentReplyContinuationButton:not(:disabled):active {
  border-radius: var(--shape-corner-medium);
}

.commentThreadLineToggle:enabled:is(:hover, :focus-visible) ~ .commentReplyRootToggle::before {
  border-color: currentcolor;
}
</style>
