import logicalSpec from 'stylelint-use-logical-spec'
import a11y from '@double-great/stylelint-a11y'
import highPerformanceAnimation from 'stylelint-high-performance-animation'
import noLayoutAnimation from './_scripts/stylelintNoLayoutAnimation.mjs'
import oklchLightness from './_scripts/stylelintOklchLightness.mjs'

const GLOBAL_PREFIX_SELECTOR = /:global\((?:[^()]|\([^()]*\))*\)\s*[^\s,]/
// A compound of only `*`, pseudo-elements and pseudo-classes other than :is(), :where() and the like,
// such as `*`, `::before` or `:not(.a)`.
const UNIVERSAL_COMPOUND = String.raw`(?:\*|::?(?!is\(|where\(|has\(|deep\(|global\(|slotted\()[\w-]+(?:\((?:[^()]|\([^()]*\))*\))?)+`
// Chromium checks a universal subject like `.a + *` against every element, and one between universal
// compounds like `* + *` or `:not(.a) ~ *` makes it restyle the contents of siblings too. Together they
// restyle all siblings of every removed element and their contents, such as each row of a long list
// when one is dismissed.
const UNIVERSAL_SIBLING_SELECTOR = new RegExp(String.raw`(?:^|[\s>+~(,])${UNIVERSAL_COMPOUND}\s*[+~]\s*${UNIVERSAL_COMPOUND}(?=$|[\s>+~),])|[+~]\s*${UNIVERSAL_COMPOUND}\s*$|:deep\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*[+~]\s*${UNIVERSAL_COMPOUND}\s*\)\s*$`)

/** @type {import('stylelint').Config} */
export default {
  plugins: [logicalSpec, ...a11y, highPerformanceAnimation, noLayoutAnimation, oklchLightness],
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
        ignorePseudoClasses: ['deep', 'global']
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
    // Chromium 119, the WebView our Android 8 tests use, can crash the renderer on these.
    'declaration-property-value-disallowed-list': [
      { '/.*/': [/\bfrom\s+color-mix\(/] },
      { message: 'Mix relative colors instead of taking a relative color of a color-mix(); Chromium 119 can crash on it' }
    ],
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
