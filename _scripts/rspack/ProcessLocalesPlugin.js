const { existsSync, readFileSync } = require('fs')
const { readFile } = require('fs/promises')
const { join } = require('path')
const { brotliCompress, constants } = require('zlib')
const { promisify } = require('util')
const { load: loadYaml } = require('js-yaml')

const brotliCompressAsync = promisify(brotliCompress)

const PLUGIN_NAME = 'ProcessLocalesPlugin'

class ProcessLocalesPlugin {
  constructor(options = {}) {
    this.compress = !!options.compress
    this.hotReload = !!options.hotReload
    this.localeSource = options.localeSource ?? 'human'
    this.allowMissing = !!options.allowMissing
    this.collectMetadata = options.collectMetadata !== false
    this.pluginName = `${PLUGIN_NAME}:${this.localeSource}`

    if (typeof options.inputDir !== 'string') {
      throw new Error('ProcessLocalesPlugin: no input directory `inputDir` specified.')
    } else if (!existsSync(options.inputDir) && !this.allowMissing) {
      throw new Error('ProcessLocalesPlugin: the specified input directory does not exist.')
    }
    this.inputDir = options.inputDir

    if (typeof options.outputDir !== 'string') {
      throw new Error('ProcessLocalesPlugin: no output directory `outputDir` specified.')
    }
    this.outputDir = options.outputDir

    /** @type {Map<string, any>} */
    this.locales = new Map()
    this.localeNames = []
    this.localeTranslationPercentages = []
    this.localeTranslationKeys = new Map()
    this.activeLocales = []
    /** The en-US messages, which decide the strings that the other locales keep */
    this.sourceMessages = null

    /** @type {Map<string, any>} */
    this.cache = new Map()

    this.filePaths = []
    this.previousTimestamps = new Map()
    this.startTime = Date.now()

    /** @type {(update: { source: string, locales: [string, string][], translationPercentages?: number[] }) => void|null} */
    this.notifyLocaleChange = null

    /** @type {Map<string, Promise<{ filename: string, json: string, output: string|Buffer }>>} */
    this.preparedOutputs = new Map()

    this.loadLocales(options.activeLocales)
  }

  /** @param {import('@rspack/core').Compiler} compiler  */
  apply(compiler) {
    const { Compilation, DefinePlugin } = compiler.rspack

    new DefinePlugin({
      'process.env.HOT_RELOAD_LOCALES': this.hotReload
    }).apply(compiler)

    compiler.hooks.thisCompilation.tap(this.pluginName, (compilation) => {
      compilation.hooks.processAssets.tapPromise({
        name: this.pluginName,
        stage: Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL
      }, async (_assets) => {
        // While running in the dev server, this hook gets called for every incremental build.
        // For incremental builds we can return the already processed versions, which saves time
        // and makes Rspack treat them as cached

        /** @type {[string, string][]} */
        const updatedLocales = []
        if (this.hotReload && !this.notifyLocaleChange) {
          console.warn('ProcessLocalesPlugin: Unable to live reload locales as `notifyLocaleChange` is not set.')
        }

        this.loadCreatedLocales()

        const promises = []
        for (const [locale, data] of this.locales) {
          promises.push(this.processLocale(locale, data, updatedLocales, compiler, compilation))
        }

        await Promise.all(promises)

        if (this.hotReload && this.notifyLocaleChange && updatedLocales.length > 0) {
          if (this.collectMetadata) this.updateTranslationPercentages()
          const update = {
            source: this.localeSource,
            locales: updatedLocales,
          }
          if (this.collectMetadata) {
            update.translationPercentages = this.localeTranslationPercentages
          }
          this.notifyLocaleChange(update)
        }
      })
    })

    compiler.hooks.beforeRun.tap(this.pluginName, () => {
      // One-off builds: compress while the modules build, which takes seconds
      for (const [locale, data] of this.locales) {
        this.preparedOutputs.set(locale, this.prepareOutput(locale, data))
      }
    })

    compiler.hooks.afterCompile.tap(this.pluginName, (compilation) => {
      if (compiler.watching) {
        // watch locale files for changes
        this.registerLocaleDependencies(compilation)
      }
    })
  }

  /** @param {import('@rspack/core').Compilation} compilation */
  registerLocaleDependencies(compilation) {
    for (const filePath of this.filePaths) {
      const dependencies = existsSync(filePath)
        ? compilation.fileDependencies
        : compilation.missingDependencies
      dependencies.add(filePath)
    }
  }

  /**
   * @param {string} locale
   * @param {any} data
   * @param {[string, string][]} updatedLocales
   * @param {import('@rspack/core').Compiler} compiler
   * @param {import('@rspack/core').Compilation} compilation
   */
  async processLocale(locale, data, updatedLocales, compiler, compilation) {
    if (compiler.watching && compiler.fileTimestamps) {
      const filePath = join(this.inputDir, `${locale}.yaml`)

      const timestamp = compiler.fileTimestamps.get(filePath)?.safeTime

      if (timestamp && timestamp > (this.previousTimestamps.get(locale) ?? this.startTime)) {
        this.previousTimestamps.set(locale, timestamp)

        const contents = await readFile(filePath, 'utf-8')
        data = loadYaml(contents)
        if (locale === 'en-US') this.sourceMessages = data
      } else if (this.cache.has(locale)) {
        const { filename, source } = this.cache.get(locale)
        compilation.emitAsset(filename, source, { minimized: true })
        return
      }
    }

    const prepared = this.preparedOutputs.get(locale)
    this.preparedOutputs.delete(locale)
    const { filename, json, output } = await (prepared ?? this.prepareOutput(locale, data))

    if (this.hotReload && compiler.fileTimestamps) {
      updatedLocales.push([locale, json])
    }

    let source = new compiler.rspack.sources.RawSource(output)

    if (compiler.watching) {
      source = new compiler.rspack.sources.CachedSource(source)
      this.cache.set(locale, { filename, source })

      // we don't need the unmodified sources anymore, as we use the cache `this.cache`
      // so we can clear this to free some memory
      this.locales.set(locale, null)
    }

    compilation.emitAsset(filename, source, { minimized: true })
  }

  /**
   * @param {string} locale
   * @param {any} data
   */
  async prepareOutput(locale, data) {
    if (locale !== 'en-US' && this.sourceMessages) this.removeOrphanedValues(data, this.sourceMessages)
    this.removeEmptyValues(data)
    this.localeTranslationKeys.set(locale, this.getTranslationKeys(data))

    const json = JSON.stringify(data)

    return this.compress
      ? { filename: `${this.outputDir}/${locale}.json.br`, json, output: await this.compressLocale(json) }
      : { filename: `${this.outputDir}/${locale}.json`, json, output: json }
  }

  /** @param {string[]|undefined} configuredLocales */
  loadLocales(configuredLocales) {
    this.activeLocales = configuredLocales ?? JSON.parse(readFileSync(`${this.inputDir}/activeLocales.json`))

    for (const locale of this.activeLocales) {
      const filePath = join(this.inputDir, `${locale}.yaml`)
      this.filePaths.push(filePath)

      if (!existsSync(filePath)) {
        if (this.allowMissing) continue
        throw new Error(`ProcessLocalesPlugin: locale file does not exist: ${filePath}`)
      }

      const contents = readFileSync(filePath, 'utf-8')
      const data = loadYaml(contents)
      this.locales.set(locale, data)
      this.localeTranslationKeys.set(locale, this.getTranslationKeys(data))
      if (locale === 'en-US') this.sourceMessages = data

      if (this.collectMetadata) this.localeNames.push(data['Locale Name'] ?? locale)
    }

    if (this.collectMetadata) this.updateTranslationPercentages()
  }

  loadCreatedLocales() {
    if (!this.allowMissing) return

    for (const locale of this.activeLocales) {
      if (this.locales.has(locale)) continue

      const filePath = join(this.inputDir, `${locale}.yaml`)
      if (!existsSync(filePath)) continue

      const data = loadYaml(readFileSync(filePath, 'utf-8'))
      this.locales.set(locale, data)
      this.localeTranslationKeys.set(locale, this.getTranslationKeys(data))
    }
  }

  /**
   * @param {object|string} data
   * @param {string[]} path
   * @param {Set<string>} keys
   * @returns {Set<string>}
   */
  getTranslationKeys(data, path = [], keys = new Set()) {
    if (typeof data !== 'object' || data === null) {
      if (data) {
        keys.add(path.join('\0'))
      }
      return keys
    }

    for (const key of Object.keys(data)) {
      if (path.length === 0 && key === 'Locale Name') {
        continue
      }

      this.getTranslationKeys(data[key], [...path, key], keys)
    }

    return keys
  }

  updateTranslationPercentages() {
    const sourceKeys = this.localeTranslationKeys.get('en-US')

    this.localeTranslationPercentages = this.activeLocales.map((locale) => {
      const translatedKeys = this.localeTranslationKeys.get(locale)
      let translationCount = 0

      for (const key of sourceKeys) {
        if (translatedKeys.has(key)) {
          translationCount += 1
        }
      }

      return Math.floor(translationCount / sourceKeys.size * 100)
    })
  }

  async compressLocale(data) {
    const buffer = Buffer.from(data, 'utf-8')

    return await brotliCompressAsync(buffer, {
      params: {
        [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
        [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
        [constants.BROTLI_PARAM_SIZE_HINT]: buffer.byteLength
      }
    })
  }

  /**
   * Drops the strings that en-US no longer has, such as those of removed or
   * renamed settings, which Crowdin and upstream merges keep in the locale
   * files. Settings search lists every message of a settings section, so they
   * would show up as results that lead nowhere.
   * @param {object} data
   * @param {object} source the en-US messages at the same path
   * @param {boolean} [root]
   */
  removeOrphanedValues(data, source, root = true) {
    for (const key of Object.keys(data)) {
      if (root && key === 'Locale Name') continue
      const value = data[key]
      const sourceValue = source[key]
      const isGroup = typeof value === 'object' && value !== null
      if (sourceValue === undefined || isGroup !== (typeof sourceValue === 'object' && sourceValue !== null)) {
        delete data[key]
      } else if (isGroup) {
        this.removeOrphanedValues(value, sourceValue, false)
      }
    }
  }

  /**
   * vue-i18n doesn't fallback if the translation is an empty string
   * so we want to get rid of them and also remove the empty objects that can get left behind
   * if we've removed all the keys and values in them
   * @param {object|string} data
   */
  removeEmptyValues(data) {
    for (const key of Object.keys(data)) {
      const value = data[key]
      if (typeof value === 'object') {
        this.removeEmptyValues(value)
      }

      if (!value || (typeof value === 'object' && Object.keys(value).length === 0)) {
        delete data[key]
      }
    }
  }
}

module.exports = ProcessLocalesPlugin
