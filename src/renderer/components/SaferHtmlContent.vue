<template>
  <div
    v-if="lenient"
    v-safer-html.lenient="html"
  />
  <div
    v-else
    v-safer-html="html"
  />
</template>

<script setup>
import { vSaferHtml } from '../directives/vSaferHtml.js'

defineProps({
  html: { type: String, default: '' },
  lenient: { type: Boolean, default: false }
})
</script>
