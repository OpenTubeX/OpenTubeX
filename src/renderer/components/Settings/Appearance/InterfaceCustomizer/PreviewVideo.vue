<!-- The example video scene that the player previews draw. -->
<template>
  <div
    class="previewVideo"
    aria-hidden="true"
  >
    <span class="previewVideoSun" />
    <span class="previewVideoHill" />
    <span class="previewVideoHill back" />
  </div>
</template>

<style scoped>
.previewVideo {
  aspect-ratio: 16 / 9;
  background: linear-gradient(180deg, #3a4d6b 0%, #c98a6b 62%, #e8b48a 100%);
  inline-size: 100%;
  inset-block-start: 50%;
  overflow: hidden;
  position: absolute;
  translate: 0 -50%;
}

.previewVideoSun {
  aspect-ratio: 1;
  background: radial-gradient(circle, #ffe2a8 0%, #ffc26e 45%, rgb(255 194 110 / 0%) 70%);
  inline-size: 26%;
  inset-block-start: 22%;
  inset-inline-start: 58%;
  position: absolute;
}

.previewVideoHill {
  aspect-ratio: 3;
  background: #2c3a4f;
  border-radius: 50% 50% 0 0;
  inline-size: 90%;
  inset-block-end: -12%;
  inset-inline-start: -10%;
  position: absolute;
}

.previewVideoHill.back {
  background: #4a5873;
  inline-size: 80%;
  inset-block-end: -6%;
  inset-inline-start: 40%;
  z-index: -1;
}
</style>
