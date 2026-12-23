<script>
import { defineComponent, h, withDirectives } from 'vue'

import { currentIconPack } from '../../icons/iconPackState'
import { getIconSvgTemplate } from '../../icons/registerMappedIcons'
import { normalizeIcon, resolveIconifyId } from '../../icons/resolveIconifyId'
import { getCustomIconImageSource } from '../../helpers/customIcons'
import FtCustomImageIcon, { applyForwardedAttrs, buildIconStyle, vSvgIcon } from './FtCustomImageIcon'

export default defineComponent({
  name: 'FtIcon',
  inheritAttrs: false,
  props: {
    icon: {
      type: [Array, String, Object],
      required: true
    },
    fixedWidth: {
      type: Boolean,
      default: false
    },
    size: {
      type: [String, Number],
      default: null
    },
    color: {
      type: String,
      default: null
    },
    spin: {
      type: Boolean,
      default: false
    },
    /** Draw from this pack instead of the selected one. It must be loaded. */
    pack: {
      type: String,
      default: null
    }
  },
  setup(props, { attrs }) {
    return () => {
      const icon = props.icon
      if (icon && typeof icon === 'object' && !Array.isArray(icon)) {
        if (icon.type === 'emoji' && typeof icon.value === 'string' && icon.value !== '') {
          /** @type {Record<string, unknown>} */
          const wrapperProps = {
            // Keyed apart from the glyph span, which has no children of its
            // own, so switching between them replaces the element.
            key: 'emoji',
            class: ['ft-custom-icon', { 'ft-custom-icon--checked': icon.checked }, attrs.class],
            style: buildIconStyle(attrs.style, props.size, props.color),
            dir: 'auto'
          }
          applyForwardedAttrs(attrs, wrapperProps)
          return h('span', wrapperProps, [
            h('span', { class: 'ft-custom-icon__emoji' }, icon.value)
          ])
        }
        const customImageSource = getCustomIconImageSource(icon)
        if (customImageSource) {
          return h(FtCustomImageIcon, {
            ...attrs,
            class: [{ 'ft-custom-icon--checked': icon.checked }, attrs.class],
            src: customImageSource,
            size: props.size,
            color: props.color
          })
        }
      }

      const activePack = props.pack ?? currentIconPack.value
      const iconifyId = resolveIconifyId(icon, activePack)
      if (!iconifyId) return null

      const svgTemplate = getIconSvgTemplate(iconifyId)
      const semanticIcon = normalizeIcon(icon)
      let className = 'ft-icon'
      if (props.fixedWidth) className += ' ft-icon--fw'
      if (props.spin) className += ' ft-icon--spin'

      /** @type {Record<string, unknown>} */
      const wrapperProps = {
        key: 'glyph',
        'data-prefix': semanticIcon?.[0],
        'data-icon': semanticIcon?.[1],
        'data-icon-pack': activePack,
        class: attrs.class ? [className, attrs.class] : className
      }
      const style = buildIconStyle(attrs.style, props.size, props.color)
      if (style !== undefined) wrapperProps.style = style
      applyForwardedAttrs(attrs, wrapperProps)

      return withDirectives(h('span', wrapperProps), [[vSvgIcon, svgTemplate]])
    }
  }
})
</script>

<style>
/* Icons with their own size keep it at every Font Size setting. Icons sized
   by the surrounding text (1em) still grow with that text. */
.ft-custom-icon,
.ft-icon,
.shaka-ui-icon {
  --font-scale: 1;
}

.ft-custom-icon {
  display: inline-flex;
  flex-shrink: 0;
  inline-size: 1em;
  block-size: 1em;
  align-items: center;
  justify-content: center;
  line-height: 1;
  object-fit: cover;
  overflow: hidden;
  position: relative;
  vertical-align: -0.125em;
}

/* A check badge in the surrounding text color. The masks cut a gap around it
   and its check mark out, so both show any background. */
.ft-custom-icon--checked {
  overflow: visible;
}

.ft-custom-icon--checked > * {
  mask: radial-gradient(circle at 80% 80%, transparent 0.39em, #000 0.41em);
}

.ft-custom-icon--checked::after {
  content: '';
  position: absolute;
  inset: 0;
  translate: 30% 30%;
  scale: 0.64;
  background-color: currentcolor;
  mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath fill-rule='evenodd' d='M8 0a8 8 0 1 0 0 16A8 8 0 1 0 8 0M3.2 8.4 4.8 6.8 6.8 8.8 11.2 4.4 12.8 6 6.8 12z'/%3E%3C/svg%3E") center / contain no-repeat;
}

.ft-custom-icon--image {
  border-radius: var(--shape-corner-extra-small);
}

.ft-custom-icon--image > img,
.customImagePlaceholder {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
  object-fit: cover;
  border-radius: inherit;
}

.ft-icon__glyph {
  display: block;

  /* Center when callers stretch .ft-icon wider than 1em (e.g. SideNav .navIcon). */
  margin-inline: auto;

  /* The glyph is 1em of the surrounding text, which grows with the Font Size
     setting. Where a caller sizes the icon itself, the glyph keeps to that box
     instead of spilling over the text beside it. */
  max-inline-size: 100%;
  max-block-size: 100%;

  /* The selected packs leave some padding in their view boxes. */
  scale: 1.2;
}

.customImageFallbackIcon > .ft-icon__glyph {
  inline-size: 100%;
  block-size: 100%;
  scale: 1;
}

.ft-custom-icon__emoji {
  align-items: center;
  display: flex;
  inset: 0;
  justify-content: center;
  line-height: 1;
  position: absolute;
}

.ft-icon {
  display: inline-block;
  flex-shrink: 0;
  inline-size: var(--icon-width, 1.25em);
  line-height: 1;
  overflow: visible;
  text-align: center;
  vertical-align: -0.125em;
}

.ft-icon--fw {
  inline-size: 1.25em;
}

.ft-icon--spin .ft-icon__glyph {
  animation: ft-icon-spin 2s linear infinite;
}

:root[data-app-hidden] .ft-icon--spin .ft-icon__glyph {
  animation-play-state: paused;
}

@keyframes ft-icon-spin {
  from {
    rotate: 0deg;
  }

  to {
    rotate: 360deg;
  }
}
</style>
