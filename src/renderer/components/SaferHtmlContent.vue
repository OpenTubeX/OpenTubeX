<template>
  <div v-safer-html.lenient="html" />
</template>

<script setup>
import { vSaferHtml } from '../directives/vSaferHtml.js'

defineProps({
  html: { type: String, default: '' }
})
</script>
