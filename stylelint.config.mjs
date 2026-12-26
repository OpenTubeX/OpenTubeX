import logicalSpec from 'stylelint-use-logical-spec'
import a11y from '@double-great/stylelint-a11y'
import highPerformanceAnimation from 'stylelint-high-performance-animation'
import noCostlyHas from './_scripts/lint/stylelintNoCostlyHas.mjs'
import noLayoutAnimation from './_scripts/lint/stylelintNoLayoutAnimation.mjs'
import oklchLightness from './_scripts/lint/stylelintOklchLightness.mjs'
import webViewFallbacks from './_scripts/lint/stylelintWebViewFallbacks.mjs'

const GLOBAL_PREFIX_SELECTOR = /:global\((?:[^()]|\([^()]*\))*\)\s*[^\s,]/
// A compound of only `*`, pseudo-elements and pseudo-classes other than :is(), :where() and the like,
// such as `*`, `::before` or `:not(.a)`.
const UNIVERSAL_COMPOUND = String.raw`(?:\*|::?(?!is\(|where\(|has\(|deep\(|global\(|slotted\()[\w-]+(?:\((?:[^()]|\([^()]*\))*\))?)+`
// Chromium checks a universal subject like `.a + *` against every element, and one between universal
// compounds like `* + *` or `:not(.a) ~ *` makes it restyle the contents of siblings too. Together they
// restyle all siblings of every removed element and their contents, such as each row of a long list
// when one is dismissed.
const UNIVERSAL_SIBLING_SELECTOR = new RegExp(String.raw`(?:^|[\s>+~(,])${UNIVERSAL_COMPOUND}\s*[+~]\s*${UNIVERSAL_COMPOUND}(?=$|[\s>+~),])|[+~]\s*${UNIVERSAL_COMPOUND}\s*$|:deep\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*[+~]\s*${UNIVERSAL_COMPOUND}\s*\)\s*$`)

// The fixed keyword outside parentheses and strings, such as in `background: url(a.png) fixed`.
const FIXED_ATTACHMENT = /^(?:[^()"']|"[^"]*"|'[^']*'|\((?:[^()"']|"[^"]*"|'[^']*'|\((?:[^()"']|"[^"]*"|'[^']*')*\))*\))*?(?<![\w-])fixed(?![\w-])/i

/** @type {import('stylelint').Config} */
export default {
  plugins: [logicalSpec, ...a11y, highPerformanceAnimation, noLayoutAnimation, oklchLightness, noCostlyHas, ...webViewFallbacks],
  extends: ['stylelint-config-standard', 'stylelint-config-sass-guidelines'],
  languageOptions: {
    syntax: {
      properties: {
        // @csstools/css-syntax-patches-for-csstree still spells these keywords
        // `anchor-valid` and `anchor-visible`; the spec and Chromium use `anchors-`.
        'position-visibility': 'always | [ anchors-valid || anchors-visible || no-overflow ]'
      }
    }
  },
  overrides: [
    {
      files: 'src/renderer/themes.css',
      rules: {
        'at-rule-disallowed-list': null,
        'rule-selector-property-disallowed-list': null
      }
    },
    {
      // Runs before themes.css loads.
      files: 'src/renderer/startup/splash.css',
      rules: {
        'rule-selector-property-disallowed-list': null
      }
    },
    {
      files: '**/*.scss',
      customSyntax: 'postcss-scss',
      rules: {
        'at-rule-prelude-no-invalid': [
          true,
          { ignoreAtRules: ['mixin'] }
        ],
        'max-nesting-depth': null,
        'selector-max-compound-selectors': null,
        'selector-no-unmatchable': null,
      }
    },
    {
      files: '**/*.vue',
      customSyntax: 'postcss-html',
      rules: {
        // Vue compiles v-bind() in <style> blocks to a custom property.
        'declaration-property-value-no-unknown': [
          true,
          { ignoreProperties: { '/.+/': '/^v-bind\\(/' } }
        ],
        'value-keyword-case': ['lower', { ignoreFunctions: ['v-bind'] }]
      }
    }
  ],
  rules: {
    'selector-no-qualifying-type': [
      true,
      {
        ignore: ['attribute']
      }
    ],
    'selector-class-pattern': null,
    'selector-id-pattern': null,
    'selector-pseudo-class-no-unknown': [
      true,
      {
        ignorePseudoClasses: ['deep', 'global', 'slotted']
      }
    ],
    'selector-disallowed-list': [
      [
        // Vue's scoped CSS drops everything after a leading :global(...), so `:global(.a) .b` styles `.a`.
        GLOBAL_PREFIX_SELECTOR,
        UNIVERSAL_SIBLING_SELECTOR
      ],
      {
        splitList: true,
        message: (/** @type {string} */ selector) => GLOBAL_PREFIX_SELECTOR.test(selector)
          ? 'Write `.a .b` instead of `:global(.a) .b`; Vue drops the selector after :global(...)'
          : `Unexpected universal selector after a sibling combinator in "${selector}", which makes Chromium restyle siblings of removed elements across the app; name the sibling, or use :not(:first-child) or :nth-child(1 of ...)`
      }
    ],
    'declaration-property-value-disallowed-list': [
      {
        // Chromium 119, the WebView our Android 8 tests use, can crash the renderer on these.
        '/.*/': [/\bfrom\s+color-mix\(/],
        // A fixed background repaints the whole scroller on every scroll frame. Skip
        // parentheses, such as url() and var(), which can contain the word.
        '/^background(-attachment)?$/': [FIXED_ATTACHMENT]
      },
      {
        message: (/** @type {string} */ _property, /** @type {string} */ value) => FIXED_ATTACHMENT.test(value)
          ? 'Unexpected fixed background, which repaints the whole scroller on every scroll frame; use FtFixedBackground or --fixed-background-host-attachment'
          : 'Mix relative colors instead of taking a relative color of a color-mix(); Chromium 119 can crash on it'
      }
    ],
    // Loading a stylesheet with @property restyles the whole page, even when the
    // property is already registered. Register properties in themes.css, which
    // loads at startup.
    'at-rule-disallowed-list': [
      ['property'],
      { message: 'Register custom properties in src/renderer/themes.css; loading a stylesheet with @property restyles the whole page' }
    ],
    // themes.css turns transitions and animations off for every element.
    'rule-selector-property-disallowed-list': [
      { '/data-reduced-motion/': ['animation', 'transition'] },
      { message: 'Reduced Motion already stops every transition and animation, see src/renderer/themes.css' }
    ],
    // On :root, html, body or .app, ahead of a universal subject, or matching
    // inline styles, a :has() restyles large parts of the page on unrelated changes.
    'opentubex/no-costly-has': true,
    'a11y/no-outline-none': true,
    // Sizes and positions animate on the main thread, which lays out and renders
    // the page on every frame. Animate transform, opacity, clip-path or filter
    // instead, or explain why the layout itself has to move.
    'plugin/no-low-performance-animation-properties': [true, {
      ignore: 'paint-properties',
      ignoreProperties: ['display', 'visibility', 'content-visibility', 'overlay']
    }],
    // Logical shorthands, flex and grid tracks, and transitions in variables,
    // which the rule above misses.
    'opentubex/oklch-lightness-scale': true,
    // Android WebViews from Chrome 111 drop these without a fallback, see
    // _scripts/lint/stylelintWebViewFallbacks.mjs.
    'opentubex/relative-color-fallback': true,
    'opentubex/popover-open-alone': true,
    'opentubex/preceding-fallback': true,
    'opentubex/linear-easing-fallback': true,
    'opentubex/no-layout-animation-properties': [true, {
      ignoreProperties: ['display', 'visibility', 'content-visibility', 'overlay']
    }],
    // overflow-block and overflow-inline need Safari 26 and Chromium 135, and
    // iOS Safari lacks resize: block, while we support iOS 17.4 and Chromium 119
    // on Android 8.
    'property-disallowed-list': [['overflow-block', 'overflow-inline']],
    'liberty/use-logical-spec': ['always', { except: [/^overflow(-[xy])?$/, 'resize'] }]
  }
}
