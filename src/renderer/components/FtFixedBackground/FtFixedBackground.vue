<template>
  <div class="fixedBackgroundLayer" />
</template>

<style scoped>
/* Chromium repaints a background with a fixed attachment on every scroll frame
   unless it is a single layer without rounded corners or shadows, and never
   composites one on low-DPI screens to keep subpixel text. Themes whose
   layered fields would repaint the feed on every frame paint them here: in a
   fixed layer the compositor keeps in place, clipped to the parent's corners.
   The parent keeps declaring its background, which this inherits, and clips
   it to --fixed-background-host-clip so it does not paint it itself. The
   layer sits below the parent's content without making the parent a stacking
   context, which would trap the parent's dropdowns, so the parent only needs
   to be positioned. A transformed ancestor, such as a watch layout area
   during the theater mode animation, contains the fixed layer instead of the
   viewport; it sets --fixed-background-inset and the size properties to
   cover the viewport again (getFixedBackgroundPlacement). */
.fixedBackgroundLayer {
  display: var(--fixed-background-display, none);
  position: absolute;
  inset: 0;
  z-index: -1;
  border-radius: inherit;
  clip-path: border-box;
  pointer-events: none;
  background-color: inherit;
  background-image: inherit;
  background-repeat: no-repeat;
  background-clip: border-area;
}

/* The parent can't hide its own background without border-area, and Firefox's
   clip-path doesn't clip the fixed field to the corners, even where it supports
   border-area (detected through ::-moz-range-track), so the parent paints it
   with a fixed attachment, see --fixed-background-host-attachment. */
@supports (not (background-clip: border-area)) or selector(::-moz-range-track) {
  .fixedBackgroundLayer {
    display: none;
  }
}

/* Reaches behind the software keyboard like the window's field (body::before). */
.fixedBackgroundLayer::before {
  content: '';
  position: fixed;
  inset: var(--fixed-background-inset, 0);
  inline-size: var(--fixed-background-inline-size, auto);
  block-size: var(--fixed-background-block-size, auto);
  margin-block-end: calc(-1 * var(--page-keyboard-height, 0px));
  background-color: inherit;
  background-image: inherit;
  background-repeat: no-repeat;
}
</style>
