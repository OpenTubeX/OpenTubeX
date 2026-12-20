import { defineComponent, h, normalizeStyle, ref, watch, withDirectives } from 'vue'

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
 * @param {string | number | null | undefined} size
 * @returns {string | null}
 */
function cssFontSizeFromIconSize(size) {
  if (size == null || size === '') {
    return null
  }
  if (typeof size === 'number' || /^\d+(\.\d+)?$/.test(String(size))) {
    return `${size}px`
  }
  // Already a CSS length (e.g. 1.2em, 20px)
  return String(size)
}

/**
 * @param {unknown} attrStyle
 * @param {string | number | null | undefined} size
 * @param {string | null | undefined} color
 */
export function buildIconStyle(attrStyle, size, color) {
  const fontSize = cssFontSizeFromIconSize(size)
  const hasColor = color != null && color !== ''
  if ((attrStyle == null || attrStyle === '') && fontSize == null && !hasColor) {
    return undefined
  }
  /** @type {Record<string, unknown>} */
  let style = {}
  if (attrStyle != null && attrStyle !== '') {
    // Wrap strings so normalizeStyle parses them into an object we can merge.
    const normalized = normalizeStyle(
      typeof attrStyle === 'string' ? [attrStyle] : attrStyle
    )
    if (normalized && typeof normalized === 'object') {
      style = { ...normalized }
    }
  }
  if (fontSize != null) {
    style.fontSize = fontSize
  }
  // Iconify glyphs paint with currentColor, so the `color` prop becomes CSS.
  if (hasColor) {
    style.color = color
  }
  return style
}

/**
 * @param {Record<string, unknown>} attrs
 * @param {Record<string, unknown>} target
 */
export function applyForwardedAttrs(attrs, target) {
  let hasAria = false
  for (const key in attrs) {
    if (key === 'class' || key === 'style') continue
    if (key === 'aria-hidden' || key === 'aria-label' || key === 'aria-labelledby') {
      hasAria = true
    }
    target[key] = attrs[key]
  }
  if (!hasAria) {
    target['aria-hidden'] = 'true'
  }
}

// Isolated stateful helper so ordinary glyph icons allocate zero refs/watchers.
export default defineComponent({
  name: 'FtCustomImageIcon',
  inheritAttrs: false,
  props: {
    src: { type: String, required: true },
    size: { type: [String, Number], default: null },
    color: { type: String, default: null }
  },
  setup(props, { attrs }) {
    const loadedCustomImage = ref(null)
    const failedCustomImage = ref(null)

    watch(() => props.src, () => {
      loadedCustomImage.value = null
      failedCustomImage.value = null
    })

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
        style: buildIconStyle(attrs.style, props.size, props.color)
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
