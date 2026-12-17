<template>
  <p
    class="navLabel"
  >
    <span :class="{ fullLabel: shortLabel }">{{ label }}</span>
    <span
      v-if="shortLabel"
      class="shortLabel"
    >{{ shortLabel }}</span>
  </p>
</template>

<script setup>
defineProps({
  label: { type: String, required: true },
  shortLabel: { type: String, default: '' }
})
</script>

<style scoped>
.shortLabel {
  display: none;
}

@media only screen and (width <= 680px) {
  /* Text that doesn't fit, such as with a large Android font size, overflows
     its destination evenly instead of into the next one. */
  .navLabel {
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .navLabel > span {
    display: block;
    white-space: nowrap;
    font-size: calc(var(--fitted-nav-label-scale, 1) * 1em);
  }

  /* SideNav measures the spelling it does not show, so it stays laid out. */
  .navLabel > .shortLabel,
  .navLabel.useShortLabel > .fullLabel {
    position: absolute;
    visibility: hidden;
  }

  .navLabel.useShortLabel > .shortLabel {
    position: static;
    visibility: inherit;
  }
}
</style>
