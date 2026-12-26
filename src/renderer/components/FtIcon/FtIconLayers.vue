<template>
  <span class="ft-icon-layers">
    <slot />
  </span>
</template>

<style>
.ft-icon-layers {
  display: inline-block;
  position: relative;
  line-height: 1;
}

.ft-icon-layers > .ft-icon {
  position: absolute;
  inset-block-start: 50%;
  /* stylelint-disable-next-line liberty/use-logical-spec -- centered with the physical translate below */
  left: 50%;
  transform: translate(-50%, -50%);
}

.ft-icon-layers > .ft-icon:first-child {
  position: relative;
  inset: auto;
  transform: none;
}
</style>
