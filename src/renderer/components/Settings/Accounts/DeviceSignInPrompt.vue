<template>
  <FtPrompt
    :label="label"
    theme="readable-width"
    fixed-layout
    @click="close"
  >
    <div class="signInContent">
      <template v-if="stage === 'warning'">
        <p class="signInWarning">
          {{ warning }}
        </p>
        <p>{{ explanation }}</p>
        <FtFlexBox class="signInActions">
          <FtButton
            :label="startLabel"
            :icon="['fas', 'right-to-bracket']"
            @click="start"
          />
        </FtFlexBox>
      </template>
      <template v-else-if="stage === 'requesting'">
        <FtLoader />
        <p aria-live="polite">
          {{ t('Settings.YouTube Account Settings.Getting Sign-In Code') }}
        </p>
      </template>
      <template v-else-if="stage === 'waiting' && code">
        <p>{{ instructions }}</p>
        <FtFlexBox class="signInActions">
          <FtButton
            :label="t('Settings.YouTube Account Settings.Open Sign-In Page')"
            :icon="['fas', 'arrow-up-right-from-square']"
            @click="openExternalLink(code.signInUrl ?? code.verificationUrl)"
          />
        </FtFlexBox>
        <p class="signInOtherDevice">
          {{ t('Settings.YouTube Account Settings.Other Device Instructions') }}
        </p>
        <p class="signInUrl">
          {{ code.verificationUrl }}
        </p>
        <p class="signInCode">
          {{ code.userCode }}
        </p>
        <FtFlexBox class="signInActions">
          <FtButton
            :label="t('Settings.YouTube Account Settings.Copy Code')"
            :icon="['fas', 'copy']"
            @click="copyCode"
          />
        </FtFlexBox>
        <div
          class="signInStatus"
          aria-live="polite"
        >
          <FtLoader
            inline
            size="1.5rem"
          />
          <span>{{ t('Settings.YouTube Account Settings.Waiting for Approval') }}</span>
        </div>
      </template>
      <template v-else>
        <p
          class="signInError"
          role="alert"
        >
          {{ error }}
        </p>
        <FtFlexBox class="signInActions">
          <FtButton
            :label="t('Settings.Sync Settings.Try Again')"
            :icon="['fas', 'arrows-rotate']"
            @click="start"
          />
        </FtFlexBox>
      </template>
    </div>
    <template #footer>
      <FtFlexBox class="signInFooter">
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
import { onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../../FtButton/FtButton.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtLoader from '../../FtLoader/FtLoader.vue'
import FtPrompt from '../../FtPrompt/FtPrompt.vue'

import { copyToClipboard, openExternalLink } from '../../../helpers/utils'
import { DeviceSignInError } from '../../../../deviceSignIn'

/**
 * A code the user enters at `verificationUrl`, like a TV app signs in.
 * `signInUrl` opens the activation page with the code filled in, where the
 * service can do that.
 * @typedef {{ userCode: string, verificationUrl: string, signInUrl?: string }} DeviceSignInCode
 */

const props = defineProps({
  label: { type: String, required: true },
  warning: { type: String, required: true },
  explanation: { type: String, required: true },
  startLabel: { type: String, required: true },
  instructions: { type: String, required: true },
  /** @type {import('vue').PropType<() => Promise<DeviceSignInCode>>} */
  requestCode: { type: Function, required: true },
  /** @type {import('vue').PropType<(code: DeviceSignInCode, signal: AbortSignal) => Promise<void>>} */
  complete: { type: Function, required: true }
})

const emit = defineEmits(['close', 'signed-in'])
const { t } = useI18n()

/** @type {import('vue').Ref<'warning' | 'requesting' | 'waiting' | 'error'>} */
const stage = ref('warning')
/** @type {import('vue').Ref<DeviceSignInCode | null>} */
const code = ref(null)
const error = ref('')

/** @type {AbortController | null} */
let attempt = null

async function start() {
  attempt?.abort()
  const controller = new AbortController()
  attempt = controller
  stage.value = 'requesting'
  code.value = null

  try {
    const signInCode = await props.requestCode()
    if (controller.signal.aborted) return
    code.value = signInCode
    stage.value = 'waiting'

    await props.complete(signInCode, controller.signal)
    emit('signed-in')
    emit('close')
  } catch (err) {
    if (controller.signal.aborted) return
    console.error(err)
    error.value = describeError(err)
    stage.value = 'error'
  }
}

/** @param {any} error */
function describeError(error) {
  if (error instanceof DeviceSignInError) {
    return error.reason === 'denied'
      ? t('Settings.YouTube Account Settings.Sign-In Denied')
      : t('Settings.YouTube Account Settings.Sign-In Code Expired')
  }
  return t('Settings.YouTube Account Settings.Sign-In Failed', { error: error?.message ?? String(error) })
}

function copyCode() {
  if (!code.value) return
  copyToClipboard(code.value.userCode, {
    messageOnSuccess: t('Settings.YouTube Account Settings.Code Copied')
  })
}

function close() {
  attempt?.abort()
  emit('close')
}

onBeforeUnmount(() => attempt?.abort())
</script>

<style scoped>
.signInContent {
  box-sizing: border-box;
  margin-inline: auto;
  max-inline-size: 38rem;
  padding-block-end: 1rem;
  text-align: center;
}

.signInActions,
.signInFooter {
  justify-content: center;
}

.signInWarning {
  font-weight: 600;
}

.signInOtherDevice {
  color: var(--secondary-text-color);
  margin-block-start: 1.5rem;
}

.signInUrl {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.signInCode {
  font-family: monospace;
  font-size: clamp(2rem, 10vi, 3rem);
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  letter-spacing: 0.15em;
  margin-block: 0.5rem;
  user-select: all;
}

.signInStatus {
  align-items: center;
  color: var(--secondary-text-color);
  display: flex;
  gap: 0.75rem;
  justify-content: center;
  margin-block-start: 0.5rem;
}

.signInError {
  color: var(--error-color, #c62828);
  overflow-wrap: anywhere;
}
</style>
