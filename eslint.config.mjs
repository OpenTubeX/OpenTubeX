import eslintPluginVue from 'eslint-plugin-vue'
import vuejsAccessibility from 'eslint-plugin-vuejs-accessibility'
import eslintPluginUnicorn from 'eslint-plugin-unicorn'
import intlifyVueI18N from '@intlify/eslint-plugin-vue-i18n'
import globals from 'globals'
import vueEslintParser from 'vue-eslint-parser'
import js from '@eslint/js'
import eslintPluginJsonc from 'eslint-plugin-jsonc'
import eslintPluginYml from 'eslint-plugin-yml'
import jsdoc from 'eslint-plugin-jsdoc'

import stylistic from '@stylistic/eslint-plugin'
import eslintPluginImportX from 'eslint-plugin-import-x'
import eslintPluginN from 'eslint-plugin-n'
import eslintPluginPromise from 'eslint-plugin-promise'
import eslintPluginEsX from 'eslint-plugin-es-x'

import activeLocales from './static/locales/activeLocales.json' with { type: 'json' }

import { defineConfig } from 'eslint/config'

const vueI18nSettings = {
  localeDir: `./static/locales/{${activeLocales.join(',')}}.yaml`,
  messageSyntaxVersion: '^11.0.0',
}

// The plugin presets and the `**/*.{js,vue}` block below allow browser and Node.js globals in all
// files, so these turn off the ones that do not exist where the code runs.
const nodeOnlyGlobals = Object.fromEntries(
  Object.keys(globals.node).filter(name => !(name in globals.browser)).map(name => [name, 'off'])
)
const browserOnlyGlobals = Object.fromEntries(
  Object.keys(globals.browser).filter(name => !(name in globals.node)).map(name => [name, 'off'])
)
// The methods of ipcMain and webContents.ipc that register handlers
const IPC_REGISTRATION_METHODS = ['handle', 'handleOnce', 'on', 'once', 'addListener', 'prependListener', 'prependOnceListener']

// Each block below that sets no-restricted-syntax replaces the earlier one, so it repeats these.
const RESTRICTED_SYNTAX = [
  {
    selector: ['ReturnStatement', 'ExpressionStatement > AssignmentExpression']
      .map(statement => `TryStatement > BlockStatement.block[body.length=1] > ${statement} > NewExpression[callee.name='URL']`)
      .join(', '),
    message: 'Use URL.parse(), which returns null for an invalid URL.',
  },
  {
    selector: [
      'ForOfStatement > ArrayExpression.right[elements.length=1]:not(:has(> SpreadElement))',
      "CallExpression > MemberExpression.callee[property.name='forEach'] > ArrayExpression[elements.length=1]:not(:has(> SpreadElement))",
    ].join(', '),
    message: 'Do not loop over an array with one element.',
  },
]

export default defineConfig([
  {
    ignores: [
      'build/',
      'dist/',
      // The JSON files inside this directory are auto-generated, so they don't follow the code style rules
      'static/geolocations/',
      // Firefox's generated loader for its translation engine
      'src/renderer/helpers/translation/bergamot/bergamot-translator.js'
    ]
  },
  {
    settings: {
      'vue-i18n': vueI18nSettings,
    },
  },
  {
    name: 'base',

    languageOptions: {
      sourceType: 'module',
      globals: {
        ...globals.node,
        document: 'readonly',
        navigator: 'readonly',
        window: 'readonly',
      },
    },

    plugins: {
      'import-x': eslintPluginImportX,
      n: eslintPluginN,
      promise: eslintPluginPromise,
    },

    rules: {
      'no-var': 'warn',
      'object-shorthand': ['warn', 'properties'],

      'accessor-pairs': ['error', { setWithoutGet: true, enforceForClassMembers: true }],
      'array-callback-return': ['error', {
        allowImplicit: false,
        checkForEach: false,
      }],
      camelcase: ['error', {
        allow: ['^UNSAFE_'],
        properties: 'never',
        ignoreGlobals: true,
      }],
      curly: ['error', 'multi-line'],
      'default-case-last': 'error',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'new-cap': ['error', { newIsCap: true, capIsNew: false, properties: true }],
      'no-array-constructor': 'error',
      'no-caller': 'error',
      'no-constant-condition': ['error', { checkLoops: false }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-eval': 'error',
      'no-extend-native': 'error',
      'no-extra-bind': 'error',
      'no-implied-eval': 'error',
      'no-iterator': 'error',
      'no-labels': ['error', { allowLoop: false, allowSwitch: false }],
      'no-lone-blocks': 'error',
      'no-multi-str': 'error',
      'no-new': 'error',
      'no-new-func': 'error',
      'no-object-constructor': 'error',
      'no-new-wrappers': 'error',
      'no-octal-escape': 'error',
      'no-proto': 'error',
      'no-redeclare': ['error', { builtinGlobals: false }],
      'no-return-assign': ['error', 'except-parens'],
      'no-self-compare': 'error',
      'no-sequences': 'error',
      'no-template-curly-in-string': 'error',
      'no-throw-literal': 'error',
      'no-undef-init': 'error',
      'no-unmodified-loop-condition': 'error',
      'no-unneeded-ternary': ['error', { defaultAssignment: false }],
      'no-restricted-syntax': ['error', ...RESTRICTED_SYNTAX],
      'no-unreachable-loop': 'error',
      'no-unused-expressions': ['error', {
        allowShortCircuit: true,
        allowTernary: true,
        allowTaggedTemplates: true,
      }],
      'no-unused-vars': ['error', {
        args: 'after-used',
        argsIgnorePattern: '^_',
        caughtErrors: 'none',
        ignoreRestSiblings: true,
        vars: 'all',
      }],
      'no-use-before-define': ['error', { functions: false, classes: false, variables: false }],
      'no-useless-call': 'error',
      'no-useless-computed-key': 'error',
      'no-useless-constructor': 'error',
      'no-useless-rename': 'error',
      'no-useless-return': 'error',
      'no-void': 'error',
      'one-var': ['error', { initialized: 'never' }],
      'prefer-const': ['error', { destructuring: 'all' }],
      'prefer-promise-reject-errors': 'error',
      'prefer-regex-literals': ['error', { disallowRedundantWrapping: true }],
      'symbol-description': 'error',
      'unicode-bom': ['error', 'never'],
      'use-isnan': ['error', {
        enforceForSwitchCase: true,
        enforceForIndexOf: true,
      }],
      'valid-typeof': ['error', { requireStringLiterals: true }],
      yoda: ['error', 'never'],

      'import-x/export': 'error',
      'import-x/first': 'error',
      'import-x/no-absolute-path': ['error', { esmodule: true, commonjs: true, amd: false }],
      'import-x/no-duplicates': 'error',
      'import-x/no-named-default': 'error',
      'import-x/no-webpack-loader-syntax': 'error',

      'n/handle-callback-err': ['error', '^(err|error)$'],
      'n/no-callback-literal': 'error',
      'n/no-deprecated-api': 'warn',
      'n/no-exports-assign': 'error',
      'n/no-new-require': 'error',
      'n/no-path-concat': 'error',
      'n/process-exit-as-throw': 'error',

      'promise/param-names': 'error',
    },
  },
  {
    name: 'style',

    plugins: {
      '@stylistic': stylistic,
    },
    rules: {
      '@stylistic/array-bracket-spacing': ['error', 'never'],
      '@stylistic/arrow-spacing': ['error', { before: true, after: true }],
      '@stylistic/block-spacing': ['error', 'always'],
      '@stylistic/brace-style': ['error', '1tbs', { allowSingleLine: true }],
      '@stylistic/comma-dangle': ['warn', {
        arrays: 'ignore',
        enums: 'ignore',
        exports: 'ignore',
        imports: 'ignore',
        objects: 'ignore',
      }],
      '@stylistic/comma-spacing': ['error', { before: false, after: true }],
      '@stylistic/comma-style': ['error', 'last'],
      '@stylistic/computed-property-spacing': ['error', 'never', { enforceForClassMembers: true }],
      '@stylistic/dot-location': ['error', 'property'],
      '@stylistic/eol-last': 'error',
      '@stylistic/function-call-spacing': ['error', 'never'],
      '@stylistic/generator-star-spacing': ['error', { before: true, after: true }],
      '@stylistic/indent': ['error', 2, {
        SwitchCase: 1,
        VariableDeclarator: 1,
        outerIIFEBody: 1,
        MemberExpression: 1,
        FunctionDeclaration: { parameters: 1, body: 1 },
        FunctionExpression: { parameters: 1, body: 1 },
        CallExpression: { arguments: 1 },
        ArrayExpression: 1,
        ObjectExpression: 1,
        ImportDeclaration: 1,
        flatTernaryExpressions: false,
        ignoreComments: false,
        ignoredNodes: ['TemplateLiteral *'],
        offsetTernaryExpressions: true,
      }],
      '@stylistic/key-spacing': ['error', { beforeColon: false, afterColon: true }],
      '@stylistic/keyword-spacing': ['error', { before: true, after: true }],
      '@stylistic/lines-between-class-members': ['error', 'always', { exceptAfterSingleLine: true }],
      '@stylistic/multiline-ternary': ['error', 'always-multiline'],
      '@stylistic/new-parens': 'error',
      '@stylistic/no-extra-parens': ['error', 'functions'],
      '@stylistic/no-floating-decimal': 'error',
      '@stylistic/no-mixed-operators': ['error', {
        groups: [
          ['==', '!=', '===', '!==', '>', '>=', '<', '<='],
          ['&&', '||'],
          ['in', 'instanceof'],
        ],
        allowSamePrecedence: true,
      }],
      '@stylistic/no-mixed-spaces-and-tabs': 'error',
      '@stylistic/no-multi-spaces': ['error', { ignoreEOLComments: true }],
      '@stylistic/no-multiple-empty-lines': ['error', { max: 1, maxBOF: 0, maxEOF: 0 }],
      '@stylistic/no-tabs': 'error',
      '@stylistic/no-trailing-spaces': 'error',
      '@stylistic/no-whitespace-before-property': 'error',
      '@stylistic/object-curly-newline': ['error', { multiline: true, consistent: true }],
      '@stylistic/object-curly-spacing': ['error', 'always'],
      '@stylistic/object-property-newline': ['error', { allowAllPropertiesOnSameLine: true }],
      '@stylistic/operator-linebreak': ['error', 'after', { overrides: { '?': 'before', ':': 'before', '|>': 'before' } }],
      '@stylistic/padded-blocks': ['error', { blocks: 'never', switches: 'never', classes: 'never' }],
      '@stylistic/quote-props': ['error', 'as-needed'],
      '@stylistic/quotes': ['error', 'single', { avoidEscape: true, allowTemplateLiterals: 'never' }],
      '@stylistic/rest-spread-spacing': ['error', 'never'],
      '@stylistic/semi': ['error', 'never'],
      '@stylistic/semi-spacing': ['error', { before: false, after: true }],
      '@stylistic/space-before-blocks': ['error', 'always'],
      '@stylistic/space-before-function-paren': ['error', 'always'],
      '@stylistic/space-in-parens': ['error', 'never'],
      '@stylistic/space-infix-ops': 'error',
      '@stylistic/space-unary-ops': ['error', { words: true, nonwords: false }],
      '@stylistic/spaced-comment': ['error', 'always', {
        line: { markers: ['*package', '!', '/', ',', '='] },
        block: { balanced: true, markers: ['*package', '!', ',', ':', '::', 'flow-include'], exceptions: ['*'] },
      }],
      '@stylistic/template-curly-spacing': ['error', 'never'],
      '@stylistic/template-tag-spacing': ['error', 'never'],
      '@stylistic/wrap-iife': ['error', 'any', { functionPrototypeMethods: true }],
      '@stylistic/yield-star-spacing': ['error', 'both'],
    },
  },

  js.configs.recommended,
  ...eslintPluginVue.configs['flat/recommended'],
  ...vuejsAccessibility.configs['flat/recommended'],
  ...intlifyVueI18N.configs.recommended,
  {
    // After the presets above, as the vue-i18n one sets ecmaVersion 2018 for all files
    name: 'syntax',
    files: ['**/*.{js,mjs,vue}'],
    languageOptions: {
      ecmaVersion: 'latest',
    },
  },
  {
    files: [
      '**/*.{js,vue}',
    ],
    ignores: [
      '_scripts/',
    ],
    plugins: {
      unicorn: eslintPluginUnicorn,
      jsdoc,
    },

    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },

      parser: vueEslintParser,
      sourceType: 'module',
    },

    rules: {
      '@stylistic/space-before-function-paren': 'off',
      '@stylistic/comma-dangle': ['error', 'only-multiline'],

      // Ban v-html as it inserts HTML via innerHTML without sanitizing it
      // if inserting raw HTML is unavoidable the custom v-safer-html directive should be used
      // which sanitizes the HTML before inserting it into the DOM
      'vue/no-v-html': 'error',

      'no-console': ['error', {
        allow: ['warn', 'error'],
      }],

      'no-unused-vars': 'warn',
      'no-undef': 'warn',
      'object-shorthand': 'off',
      'vue/multi-word-component-names': 'off',

      // `v-safer-html` fills the element with sanitized HTML, just like `v-html` does,
      // and `FtVerifiedBadge` renders the name it is given
      'vuejs-accessibility/heading-has-content': ['error', {
        accessibleChildren: ['FtVerifiedBadge'],
        accessibleDirectives: ['safer-html'],
      }],

      'vuejs-accessibility/label-has-for': ['error', {
        required: {
          some: ['nesting', 'id'],
        },
      }],

      'vuejs-accessibility/no-static-element-interactions': 'off',
      'unicorn/better-regex': 'error',
      'unicorn/prefer-single-call': 'error',
      'unicorn/prefer-keyboard-event-key': 'error',
      'unicorn/prefer-regexp-test': 'error',
      'unicorn/prefer-string-replace-all': 'error',
      'unicorn/prefer-optional-catch-binding': 'error',
      'unicorn/prefer-date-now': 'error',
      'unicorn/prefer-array-index-of': 'error',
      'unicorn/prefer-abort-signal-any': 'error',
      'unicorn/prefer-abort-signal-timeout': 'error',
      'unicorn/prefer-url-can-parse': 'error',
      '@intlify/vue-i18n/no-dynamic-keys': 'error',
      '@intlify/vue-i18n/no-duplicate-keys-in-locale': 'error',

      '@intlify/vue-i18n/no-raw-text': ['error', {
        attributes: {
          '/.+/': [
            'title',
            'aria-label',
            'aria-placeholder',
            'aria-roledescription',
            'aria-valuetext',
            'tooltip',
            'message',
          ],

          input: ['placeholder', 'value'],
          img: ['alt'],
        },

        ignoreText: ['-', '•', '/', 'YouTube', 'Invidious', 'FreeTube'],
      }],

      'vue/no-unused-emit-declarations': 'error',
      'vue/prefer-use-template-ref': 'error',
      // FtIcon hides itself unless it has a label, and FtTabs sets its role.
      'vue/no-restricted-static-attribute': ['error', { key: 'aria-hidden', element: 'FtIcon' }, { key: 'role', element: 'FtTabs' }],
      'vue/no-restricted-v-bind': ['error', { argument: 'aria-hidden', element: 'FtIcon' }, { argument: 'role', element: 'FtTabs' }],
      // v-overlay-scrollbars is registered globally in main.js, and Watch.js,
      // which the rule doesn't read, registers v-panel-slots for Watch.vue
      'vue/no-undef-directives': ['error', { ignore: ['overlay-scrollbars', 'panel-slots'] }],
      // Native slots of the Swiper custom element, not Vue slots.
      'vue/no-deprecated-slot-attribute': ['error', { ignoreParents: ['swiper-container'] }],

      'jsdoc/check-alignment': 'error',
      'jsdoc/check-property-names': 'error',
      'jsdoc/check-param-names': 'error',
      'jsdoc/check-syntax': 'error',
      'jsdoc/check-template-names': 'error',
      'jsdoc/check-types': 'error',
      'jsdoc/no-bad-blocks': 'error',
      'jsdoc/no-multi-asterisks': 'error',
    },
  },

  {
    // Not Watch.js, whose properties come from several files.
    files: ['src/renderer/**/*.vue'],
    rules: {
      'vue/no-undef-properties': ['error', { ignores: ['/^\\$/'] }],
      'vue/no-unused-properties': 'error',
    },
  },
  {
    // These hand their props over as a whole.
    files: ['src/renderer/components/FtShakaVideoPlayer/FtShakaVideoPlayer.vue', 'src/renderer/components/TabBar/TabTooltip.vue'],
    rules: {
      'vue/no-unused-properties': 'off',
    },
  },
  {
    files: ['src/main/index.js'],
    languageOptions: {
      globals: {
        __FREETUBE_ALLOWED_PATHS__: 'readable'
      }
    }
  },
  {
    files: ['**/*.json'],
    ignores: [
      '_scripts/',
    ],

    extends: [eslintPluginJsonc.configs['recommended-with-json']],
    rules: {
      '@stylistic/no-tabs': 'off',
      '@stylistic/comma-spacing': 'off',
      '@stylistic/eol-last': 'off',
      'no-irregular-whitespace': 'off',
    },
  },
  {
    files: ['**/*.{yml,yaml}'],
    ignores: [
      '.github/',
      '_scripts/'
    ],

    extends: [eslintPluginYml.configs.recommended],

    rules: {
      'yml/no-irregular-whitespace': 'off',
      '@stylistic/spaced-comment': 'off',
    },
  },
  {
    files: ['.github/**/*.{yml,yaml}'],

    rules: {
      'yml/no-empty-mapping-value': 'off',
      'yml/no-irregular-whitespace': 'off',
    },
  },
  {
    files: ['_scripts/**/*.js'],
    languageOptions: {
      globals: globals.node,
      ecmaVersion: 'latest',
      sourceType: 'commonjs'
    },

    plugins: {
      unicorn: eslintPluginUnicorn,
    },

    rules: {
      '@stylistic/space-before-function-paren': 'off',
      '@stylistic/comma-dangle': ['error', 'only-multiline'],
      'no-console': 'off',
      'unicorn/better-regex': 'error',
      'unicorn/prefer-optional-catch-binding': 'error',
      'unicorn/prefer-date-now': 'error',
      'unicorn/prefer-array-index-of': 'error',
    }
  },
  {
    files: ['_scripts/**/*.mjs'],
    languageOptions: {
      globals: globals.node,
      ecmaVersion: 'latest',
      sourceType: 'module',
    },

    plugins: {
      unicorn: eslintPluginUnicorn,
    },

    rules: {
      'no-console': 'off',
      '@stylistic/space-before-function-paren': 'off',
      '@stylistic/comma-dangle': ['error', 'only-multiline'],
      'unicorn/better-regex': 'error',
      'unicorn/prefer-optional-catch-binding': 'error',
      'unicorn/prefer-date-now': 'error',
      'unicorn/prefer-array-index-of': 'error',
      'unicorn/prefer-import-meta-properties': 'error',
    }
  },
  {
    files: ['e2e/**/*.mjs', 'tests/**/*.mjs'],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
      ecmaVersion: 'latest',
      sourceType: 'module',
    },
    rules: {
      '@stylistic/space-before-function-paren': 'off',
      '@stylistic/comma-dangle': ['error', 'only-multiline'],
    },
  },
  {
    name: 'tests',
    files: ['tests/**/*.mjs'],
    rules: {
      // Tests compile source excerpts with `new Function`
      'no-new-func': 'off',
      // Tests stub built-in prototype methods and restore them afterwards
      'no-extend-native': 'off',
      // Captured listeners and watch callbacks take data, not an error, first
      'n/no-callback-literal': 'off',
      // Wait loops poll variables that asynchronous callbacks assign
      'no-unmodified-loop-condition': 'off',
      // Mocks record writes through setter-only properties
      'accessor-pairs': 'off',
      // Tests register several stub components in one file
      'vue/one-component-per-file': 'off',
    },
  },
  {
    name: 'browser-globals',
    files: ['src/renderer/**/*.{js,vue}', 'browser-extension/*.js'],
    languageOptions: {
      globals: nodeOnlyGlobals,
    },
  },
  {
    files: ['src/renderer/**/*.{js,vue}'],
    languageOptions: {
      globals: {
        // Rspack replaces process.env.* and process.platform at build time
        process: 'readonly',
      },
    },
  },
  {
    // The renderer also runs in Android WebViews from MIN_CHROME_VERSION in
    // _scripts/rspack/minimizers.js (Chrome 111). The bundler lowers syntax, not
    // built-ins, so newer ones need feature detection or a polyfill in
    // src/renderer/helpers/polyfills.js.
    name: 'webview-built-ins',
    files: ['src/renderer/**/*.{js,vue}'],
    plugins: { 'es-x': eslintPluginEsX },
    rules: {
      ...eslintPluginEsX.configs['flat/no-new-in-es2024'].rules,
      ...eslintPluginEsX.configs['flat/no-new-in-es2025'].rules,
      ...eslintPluginEsX.configs['flat/no-new-in-es2026'].rules,
      // Chrome 111 has these.
      'es-x/no-atomics-waitasync': 'off',
      'es-x/no-resizable-and-growable-arraybuffers': 'off',
      'es-x/no-string-prototype-iswellformed': 'off',
      'es-x/no-string-prototype-towellformed': 'off',
      // polyfills.js adds it.
      'es-x/no-promise-withresolvers': 'off',
      // The bundler resolves module syntax.
      'es-x/no-dynamic-import-options': 'off',
      'es-x/no-import-attributes': 'off',
      'es-x/no-json-modules': 'off',
      'es-x/no-trailing-dynamic-import-commas': 'off',
      'no-restricted-syntax': ['error', ...RESTRICTED_SYNTAX, ...[
        String.raw`CallExpression[callee.property.name=/^(matches|closest|querySelector|querySelectorAll)$/] > Literal[value=/:dir\(/]`,
        String.raw`CallExpression[callee.property.name=/^(matches|closest|querySelector|querySelectorAll)$/] > TemplateLiteral > TemplateElement[value.raw=/:dir\(/]`,
      ].map(selector => ({
        selector,
        message: 'WebViews before Chrome 120 reject :dir() in selectors; read the dir attribute instead.',
      })), {
        selector: "CallExpression[callee.property.name='checkVisibility']",
        message: 'Use isRendered() from helpers/rendered.js, which keeps Chromium 156 from crashing on elements of hidden pages.',
      }],
    },
  },
  {
    files: ['static/pwabuilder-sw.js'],
    languageOptions: {
      globals: {
        ...nodeOnlyGlobals,
        ...Object.fromEntries(
          Object.keys(globals.browser).filter(name => !(name in globals.serviceworker)).map(name => [name, 'off'])
        ),
        ...globals.serviceworker,
      },
    },
  },
  {
    name: 'node-globals',
    files: ['src/main/**/*.js'],
    languageOptions: {
      globals: browserOnlyGlobals,
    },
  },
  {
    // Every IPC handler must reject senders other than OpenTubeX pages, so they
    // register through handleTrusted and onTrusted, which check them.
    name: 'trusted-ipc',
    files: ['src/main/**/*.js'],
    ignores: ['src/main/ipc.js'],
    rules: {
      'no-restricted-properties': ['error', ...IPC_REGISTRATION_METHODS.map(property => ({
        object: 'ipcMain',
        property,
        message: 'Register IPC handlers with handleTrusted or onTrusted from src/main/ipc.js.',
      }))],
      // Importing ipcMain anywhere else would allow aliases (`ipcMain as ipc`)
      // that the property rule below can't see.
      'no-restricted-imports': ['error', {
        paths: [{
          name: 'electron',
          importNames: ['ipcMain'],
          message: 'Register IPC handlers with handleTrusted or onTrusted from src/main/ipc.js.',
        }],
      }],
      'no-restricted-syntax': ['error', ...RESTRICTED_SYNTAX, {
        selector: `MemberExpression[object.property.name='ipc'][property.name=/^(${IPC_REGISTRATION_METHODS.join('|')})$/]`,
        message: 'Register IPC handlers with handleTrusted or onTrusted and their `ipc` option.',
      }, {
        selector: `MemberExpression[object.name='ipc'][property.name=/^(${IPC_REGISTRATION_METHODS.join('|')})$/]`,
        message: 'Register IPC handlers with handleTrusted or onTrusted and their `ipc` option.',
      }, {
        selector: [
          'MemberExpression[property.name="ipcMain"]',
          'MemberExpression[computed=true][object.name="ipcMain"]',
          'MemberExpression[computed=true][object.property.name="ipc"]',
          'MemberExpression[computed=true][object.name="ipc"]',
        ].join(', '),
        message: 'Register IPC handlers with handleTrusted or onTrusted from src/main/ipc.js.',
      }],
    },
  },
  {
    // The main process, preload and shared modules have no import cycles; keep
    // it that way. The renderer still has some, so it is not checked yet.
    // _scripts/rspack/ProcessBoundaryPlugin.js keeps renderer-only code out of them.
    name: 'process-boundaries',
    files: ['src/main/**/*.js', 'src/preload/**/*.js', 'src/datastores/**/*.js', 'src/*.js'],
    rules: {
      'import-x/no-cycle': ['error', { ignoreExternal: true }],
    },
  }
])
