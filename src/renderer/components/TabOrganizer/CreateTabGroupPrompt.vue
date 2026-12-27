<template>
  <FtPrompt
    :label="t('Tab Organizer.Create Group')"
    :busy="isCreating"
    autosize
    fixed-layout
    initial-focus=".groupNameInput .ft-input"
    @click="close"
  >
    <FtInput
      ref="nameInput"
      class="groupNameInput"
      :label="t('Tab Organizer.Group Name')"
      :placeholder="t('Form Inputs.Example', { example: t('Tab Organizer.Icon Labels.Music') })"
      :value="name"
      :maxlength="80"
      :show-action-button="false"
      @input="name = $event"
      @click="create"
      @keydown.tab="trapFocus"
    />
    <template #footer>
      <FtFlexBox @keydown.tab="trapFocus">
        <FtButton
          :label="t('Tab Organizer.Create Group')"
          :icon="['fas', 'plus']"
          :disabled="name.trim().length === 0 || isCreating"
          @click="create"
        />
        <FtButton
          :label="t('Cancel')"
          :icon="['fas', 'xmark']"
          @click="close"
        />
      </FtFlexBox>
    </template>
  </FtPrompt>
</template>

<script setup>
import { ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { trapTabKey } from '../../helpers/focusTrap'
import { showToast } from '../../helpers/utils'
import store from '../../store/index'
import FtButton from '../FtButton/FtButton.vue'
import FtInput from '../FtInput/FtInput.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtPrompt from '../FtPrompt/FtPrompt.vue'

const props = defineProps({
  /** The tabs that move to the new group */
  tabIds: {
    type: Array,
    required: true
  }
})

const emit = defineEmits(['close'])
const { t } = useI18n()
const name = ref('')
const isCreating = ref(false)
const nameInput = useTemplateRef('nameInput')
// Lets a retry reuse the group when only moving the tabs failed
let pendingGroup = null

function close() {
  if (!isCreating.value) emit('close')
}

async function create() {
  const groupName = name.value.trim()
  if (groupName.length === 0 || isCreating.value) return
  isCreating.value = true
  try {
    let group = pendingGroup?.name === groupName ? pendingGroup.group : null
    if (!group) {
      group = await store.dispatch('createTabGroup', {
        name: groupName,
        color: null
      })
      if (!group) return
      pendingGroup = { name: groupName, group }
    }

    if (props.tabIds.length > 0) {
      await store.dispatch('setTabsGroup', {
        tabIds: [...props.tabIds],
        groupId: group.id
      })
    }
    emit('close')
  } catch (error) {
    showToast({
      message: error.message ?? String(error),
      icon: ['fas', 'circle-exclamation']
    })
  } finally {
    isCreating.value = false
  }
}

function trapFocus(event) {
  trapTabKey(event, nameInput.value?.$el.closest('[role="dialog"]'))
}
</script>

<style scoped>
.groupNameInput {
  --input-bottom-spacing: 0;

  inline-size: min(420px, calc(100vi - 100px));
  max-inline-size: 100%;
}
</style>
