import { defineComponent, h, ref, withDirectives } from 'vue'

import { getIconSvgTemplate } from '../../icons/registerMappedIcons'
import { resolveIconifyId } from '../../icons/resolveIconifyId'

export const vSvgIcon = {
  mounted(element, binding) {
    if (binding.value) {
      element.appendChild(binding.value.cloneNode(true))
    }
  },
  updated(element, binding) {
    if (binding.value === binding.oldValue) return
    if (binding.value) {
      element.replaceChildren(binding.value.cloneNode(true))
    } else {
      element.replaceChildren()
    }
  }
}

/**
 * Iconify glyphs paint with currentColor, so the `color` prop becomes CSS.
 * @param {unknown} attrStyle
 * @param {string | null | undefined} color
 */
export function buildIconStyle(attrStyle, color) {
  return color ? [attrStyle, { color }] : attrStyle
}

/**
 * @param {Record<string, unknown>} attrs
 * @param {Record<string, unknown>} target
 */
export function applyForwardedAttrs(attrs, target) {
  let hasAria = false
  for (const key in attrs) {
    if (key === 'class' || key === 'style') continue
    if (attrs[key] != null && (key === 'aria-hidden' || key === 'aria-label' || key === 'aria-labelledby')) {
      hasAria = true
    }
    target[key] = attrs[key]
  }
  if (!hasAria) {
    target['aria-hidden'] = 'true'
  }
}

// Isolated stateful helper so ordinary glyph icons allocate zero refs.
export default defineComponent({
  name: 'FtCustomImageIcon',
  inheritAttrs: false,
  props: {
    src: { type: String, required: true },
    color: { type: String, default: null }
  },
  setup(props, { attrs }) {
    const loadedCustomImage = ref(null)
    const failedCustomImage = ref(null)

    function checkCachedImage({ el: image, props: imageProps }) {
      if (!image.complete) return
      if (image.naturalWidth) {
        loadedCustomImage.value = imageProps.src
      } else {
        failedCustomImage.value = imageProps.src
      }
    }

    return () => {
      const src = props.src
      const isLoaded = loadedCustomImage.value === src
      const isFailed = failedCustomImage.value === src
      /** @type {Record<string, unknown>} */
      const wrapperProps = {
        class: ['ft-custom-icon ft-custom-icon--image', attrs.class],
        style: buildIconStyle(attrs.style, props.color)
      }
      applyForwardedAttrs(attrs, wrapperProps)

      const children = [
        h('img', {
          src,
          style: { visibility: isLoaded ? 'visible' : 'hidden' },
          alt: '',
          draggable: 'false',
          onLoad: () => { loadedCustomImage.value = src },
          onError: () => { failedCustomImage.value = src; loadedCustomImage.value = null },
          onVnodeMounted: checkCachedImage,
          onVnodeUpdated: checkCachedImage
        })
      ]

      if (!isLoaded && !isFailed) {
        children.push(h('span', {
          // Keyed apart from the fallback, whose cloned glyph would stay in
          // a patched span.
          key: 'shimmer',
          class: 'customImagePlaceholder ft-shimmer',
          'aria-hidden': 'true'
        }))
      } else if (!isLoaded) {
        const fallbackSvg = getIconSvgTemplate(resolveIconifyId(['fas', 'file-image']))
        children.push(withDirectives(
          h('span', {
            key: 'fallback',
            class: 'customImagePlaceholder customImageFallbackIcon',
            'aria-hidden': 'true'
          }),
          [[vSvgIcon, fallbackSvg]]
        ))
      }

      return h('span', wrapperProps, children)
    }
  }
})
