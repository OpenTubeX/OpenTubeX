/**
 * Regenerates the icons of the native Android interface from the renderer's
 * icon registry, its icon pack bundles (see iconifyBundle.mjs) and its own
 * glyphs. Android draws them as paths, so this turns the few SVG features they
 * use into paths, transforms and cuts. Icons.kt describes the format.
 *
 * Usage: node _scripts/android/icons.mjs [--check]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { PlayerIcons, ZOOM_IN_ICON_VIEWBOX } from '../../src/constants.js'
import { CUSTOM_ICONS } from '../../src/renderer/icons/customIcons.js'
import { resolveMappedIcon } from '../../src/renderer/icons/iconMappingResolver.js'

const root = join(import.meta.dirname, '../..')
const resources = join(root, 'android/app/src/nativeUi/res')
const readJson = path => JSON.parse(readFileSync(join(root, path), 'utf8'))
const iconMap = readJson('src/renderer/icons/iconMap.json')
const GRID = 24

/** The attributes of the first tag in some markup. */
const attributesOf = tag => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value]))
const round = value => Number(value.toFixed(5)).toString()

/** SVG matrices as [a, b, c, d, e, f]. The result applies `inner` first. */
const multiply = ([a, b, c, d, e, f], [a2, b2, c2, d2, e2, f2]) => [
  a * a2 + c * b2, b * a2 + d * b2, a * c2 + c * d2, b * c2 + d * d2, a * e2 + c * f2 + e, b * e2 + d * f2 + f,
]
const IDENTITY = [1, 0, 0, 1, 0, 0]

function parseTransform(text = '') {
  return [...text.matchAll(/(\w+)\(([^)]*)\)/g)].reduce((matrix, [, name, list]) => {
    const [x, y = 0, z = 0] = list.trim().split(/[\s,]+/).map(Number)
    if (name === 'translate') return multiply(matrix, [1, 0, 0, 1, x, y])
    if (name === 'scale') return multiply(matrix, [x, 0, 0, list.trim().includes(' ') ? y : x, 0, 0])
    if (name === 'rotate') {
      const angle = x * Math.PI / 180
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
      return multiply(matrix, multiply([1, 0, 0, 1, y, z], multiply([cos, sin, -sin, cos, 0, 0], [1, 0, 0, 1, -y, -z])))
    }
    throw new Error(`Unsupported transform ${name}`)
  }, IDENTITY)
}

/** The outline of a straight stroke, the only kind the icons have. */
function outlineOfStroke({ d, 'stroke-width': width, 'stroke-linecap': cap }) {
  const line = /^M([\d.]+) ([\d.]+)L([\d.]+) ([\d.]+)$/.exec(d)
  if (!line) throw new Error(`Unsupported stroke ${d}`)
  const [x1, y1, x2, y2] = line.slice(1).map(Number)
  const radius = width / 2
  const length = Math.hypot(x2 - x1, y2 - y1)
  const [nx, ny] = [(y1 - y2) / length * radius, (x2 - x1) / length * radius]
  const point = (x, y) => `${round(x)} ${round(y)}`
  const end = to => cap === 'round' ? `A${round(radius)} ${round(radius)} 0 0 0 ${to}` : `L${to}`
  return `M${point(x1 + nx, y1 + ny)}L${point(x2 + nx, y2 + ny)}${end(point(x2 - nx, y2 - ny))}L${point(x1 - nx, y1 - ny)}${end(point(x1 + nx, y1 + ny))}Z`
}

function outlineOfCircle({ cx, cy, r }) {
  return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`
}

/** How many numbers each command takes. */
const ARGUMENTS = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 }

/** The numbers of a command. The flags of arcs can stand without a separator. */
function readNumbers(type, list) {
  const numbers = []
  const pattern = /[\s,]*([+-]?(?:\d*\.\d+|\d+))/y
  const flag = /[\s,]*([01])/y
  let position = 0
  while (position < list.trimEnd().length) {
    const index = numbers.length % 7
    const next = type === 'a' && (index === 3 || index === 4) ? flag : pattern
    next.lastIndex = position
    const match = next.exec(list)
    if (!match) throw new Error(`Unsupported numbers ${list}`)
    numbers.push(Number(match[1]))
    position = next.lastIndex
  }
  return numbers
}

/**
 * Makes relative moves after a closed shape absolute. Before Android 9 they
 * start at the last point of that shape instead of its first one.
 */
function withAbsoluteMoves(data) {
  let result = ''
  let [x, y, startX, startY] = [0, 0, 0, 0]
  let isClosed = false
  for (const [command, letter, list] of data.matchAll(/([a-z])([^a-z]*)/gi)) {
    const type = letter.toLowerCase()
    const count = ARGUMENTS[type]
    const numbers = readNumbers(type, list)
    if (count === undefined || (count === 0 ? numbers.length > 0 : numbers.length % count > 0)) throw new Error(`Unsupported path data ${command}`)
    const [originX, originY] = [x, y]
    for (let i = 0; i < Math.max(numbers.length, 1); i += count || 1) {
      const [baseX, baseY] = letter === type ? [x, y] : [0, 0]
      if (type === 'z') [x, y] = [startX, startY]
      else if (type === 'h') x = baseX + numbers[i]
      else if (type === 'v') y = baseY + numbers[i]
      else [x, y] = [baseX + numbers[i + count - 2], baseY + numbers[i + count - 1]]
      if (type === 'm' && i === 0) [startX, startY] = [x, y]
    }
    result += letter === 'm' && isClosed
      ? `M${round(originX + numbers[0])} ${round(originY + numbers[1])}${numbers.length > 2 ? `l${numbers.slice(2).join(' ')}` : ''}`
      : command
    isClosed = type === 'z'
  }
  return result
}

/** @returns {string} the icon's layers, see Icons.kt */
function convert(id, { body, width = GRID, height = GRID }) {
  if (width !== height) throw new Error(`${id} is not square`)
  const layers = []
  const add = (path, matrix, options = '') => {
    if (/[:\t\n]/.test(path)) throw new Error(`${id} has unexpected path data`)
    const transform = matrix.some((value, index) => Math.abs(value - IDENTITY[index]) > 1e-6) ? `m${matrix.map(round).join(',')};` : ''
    layers.push(`${options}${transform}:${withAbsoluteMoves(path)}`)
  }
  const scale = GRID / width
  const transforms = [[scale, 0, 0, scale, 0, 0]]
  let inMask = false
  let cut = ''
  for (const [tag, closing, name] of body.matchAll(/<(\/?)(\w+)[^>]*>/g)) {
    const attributes = attributesOf(tag)
    if (name === 'mask') {
      inMask = closing === ''
    } else if (name === 'g') {
      if (closing) transforms.pop()
      else transforms.push(multiply(transforms.at(-1), parseTransform(attributes.transform)))
    } else if (name === 'path' && inMask) {
      cut = outlineOfStroke(attributes)
    } else if (name === 'path' || name === 'circle') {
      const matrix = multiply(transforms.at(-1), parseTransform(attributes.transform))
      const path = name === 'circle'
        ? outlineOfCircle(Object.fromEntries(['cx', 'cy', 'r'].map(key => [key, Number(attributes[key])])))
        : attributes.stroke ? outlineOfStroke(attributes) : attributes.d
      const alpha = attributes['fill-opacity'] ? `a${attributes['fill-opacity']};` : ''
      add(path, matrix, (attributes['fill-rule'] === 'evenodd' ? 'e;' : '') + alpha)
      if (attributes.mask) add(cut, matrix, 'x;')
    } else if (!(name === 'rect' && inMask)) {
      throw new Error(`${id} uses <${name}>`)
    }
  }
  return layers.join('\t')
}

function generatePack(pack) {
  const bundle = readJson(`src/renderer/icons/iconifyBundles/${pack}.json`)
  /** @type {Map<string, string[]>} the names of each glyph */
  const names = new Map()
  const add = (name, id) => names.set(id, [...names.get(id) ?? [], name])
  for (const [name, mapping] of Object.entries(iconMap)) {
    const plain = resolveMappedIcon(['fas', name], pack, iconMap)
    add(name, plain)
    // The brand's logo and the outlined variant, where they are another glyph.
    if (mapping.simple) add(`fab:${name}`, resolveMappedIcon(['fab', name], pack, iconMap))
    const outlined = resolveMappedIcon(['far', name], pack, iconMap)
    if (outlined !== plain) add(`far:${name}`, outlined)
  }
  for (const name of Object.keys(CUSTOM_ICONS)) {
    if (!Object.hasOwn(iconMap, name)) add(name, `otx:${name}`)
  }
  return [...names].map(([id, aliases]) => {
    const icon = id.startsWith('otx:') ? CUSTOM_ICONS[id.slice(4)] : bundle[id]
    if (!icon) throw new Error(`Missing ${id}`)
    return `${aliases.join(',')}\t${convert(id, icon)}\n`
  }).join('')
}

/** The logo's parts are tinted with the theme's logo colors, so their own color does not matter. */
function generateLogo(file) {
  const svg = readFileSync(join(root, '_icons', file), 'utf8')
  const { width, height, viewBox } = attributesOf(/<svg[^>]*>/.exec(svg)[0])
  const [, , viewportWidth, viewportHeight] = viewBox.split(' ')
  const paths = [...svg.matchAll(/<path[^>]*>/g)].map(([tag]) => `    <path
        android:fillColor="#FFFFFFFF"
        android:pathData="${withAbsoluteMoves(attributesOf(tag).d)}" />\n`)
  return `<!-- Generated by _scripts/android/icons.mjs -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="${width}dp"
    android:height="${height}dp"
    android:viewportWidth="${viewportWidth}"
    android:viewportHeight="${viewportHeight}">
${paths.join('')}</vector>\n`
}

/** The player shows the same glyphs with every pack, most of them Shaka's. */
function generatePlayerIcons() {
  const shaka = { ui: { Enums: {} } }
  // eslint-disable-next-line no-new-func -- The file only assigns constants to Closure's namespaces.
  new Function('goog', 'shaka', readFileSync(join(root, 'node_modules/shaka-player/ui/enums.js'), 'utf8'))({ provide() {} }, shaka)
  // These components need a browser, so their constants cannot be imported.
  const constant = (component, pattern) => pattern.exec(readFileSync(join(root, `src/renderer/components/FtShakaVideoPlayer/player-components/${component}.js`), 'utf8'))[1]
  const repeatIcon = name => constant('AbRepeatControl', new RegExp(`const ${name} = Object\\.freeze\\(\\{\\s+path: '([^']+)',\\s+viewBox: '0 0 ${GRID} ${GRID}'`))
  if (ZOOM_IN_ICON_VIEWBOX !== `0 0 ${GRID} ${GRID}`) throw new Error('The zoom icon has another grid')
  const smallGlyphs = {
    zoom: PlayerIcons.ZOOM_IN_ROUNDED,
    abRepeat: repeatIcon('AB_REPEAT_ICON'),
    clearAbRepeat: repeatIcon('CLEAR_AB_REPEAT_ICON'),
  }
  const glyphs = {
    ...shaka.ui.Enums.MaterialDesignSVGIcons,
    ...PlayerIcons,
    CLOSED_CAPTIONS_OUTLINED: constant('CaptionToggleButton', /const CLOSED_CAPTIONS_OUTLINED = '([^']+)'/),
  }
  const names = {
    captions: 'CLOSED_CAPTIONS',
    captionsOff: 'CLOSED_CAPTIONS_OFF',
    captionsOutlined: 'CLOSED_CAPTIONS_OUTLINED',
    chapters: 'CHAPTER',
    menu: 'OPEN_OVERFLOW',
    fullscreen: 'FULLSCREEN',
    compress: 'EXIT_FULLSCREEN',
    pictureInPicture: 'PIP',
    play: 'PLAY',
    pause: 'PAUSE',
    replay: 'REPLAY',
    previous: 'SKIP_PREVIOUS',
    next: 'SKIP_NEXT',
    close: 'CLOSE',
    back: 'BACK',
    quality: 'TUNE_FILLED',
    playbackRate: 'PLAYBACK_RATE',
    voice: 'RECORD_VOICE_OVER_FILLED',
    sleepTimer: 'TIMER_FILLED',
    autoplayOn: 'PLAY_CIRCLE_FILLED',
    autoplayOff: 'PAUSE_CIRCLE_FILLED',
    ambientMode: 'LIGHT_MODE_FILLED',
    musicVisualizer: 'INSERT_CHART_FILLED',
    loopOn: 'LOOP',
    loopOff: 'UNLOOP',
    screenshot: 'PHOTO_CAMERA_FILLED',
    timestampNote: 'EDIT_NOTE_DEFAULT',
    timestampMarker: 'FLAG_DEFAULT',
    info: 'INFO_FILLED',
    recenter: 'RECENTER_VR',
    stereoscopic: 'TOGGLE_STEREOSCOPIC',
    captionSize: 'CLOSED_CAPTIONS_SIZE',
    captionPosition: 'CLOSED_CAPTIONS_POSITION',
    captionFont: 'CLOSED_CAPTIONS_FONT_FAMILY',
    captionColor: 'CLOSED_CAPTIONS_FONT_COLOR',
    captionOpacity: 'CLOSED_CAPTIONS_FONT_OPACITY',
    captionBackground: 'CLOSED_CAPTIONS_BACKGROUND_COLOR',
    captionBackgroundOpacity: 'CLOSED_CAPTIONS_BACKGROUND_OPACITY',
    captionEdge: 'CLOSED_CAPTIONS_CHARACTER_EDGE_STYLE',
    reset: 'RESET',
  }
  const line = (name, path, transform) => `player:${name}\t${convert(name, { body: `<path transform="${transform}" d="${path}"/>` })}\n`
  return [
    ...Object.entries(names).map(([name, id]) => line(name, glyphs[id], `scale(${GRID / 960}) translate(0, 960)`)),
    ...Object.entries(smallGlyphs).map(([name, path]) => line(name, path, '')),
  ].join('')
}

const files = {
  'raw/icons_material.txt': generatePack('material'),
  'raw/icons_remix.txt': generatePack('remix'),
  'raw/icons_player.txt': generatePlayerIcons(),
  'drawable/logo_mark.xml': generateLogo('iconWhiteSmall.svg'),
  'drawable/logo_wordmark.xml': generateLogo('textWhiteSmall.svg'),
}
const check = process.argv.includes('--check')
for (const [name, content] of Object.entries(files)) {
  const target = join(resources, name)
  if (check) {
    let current = ''
    try {
      current = readFileSync(target, 'utf8')
    } catch {}
    if (current !== content) {
      console.error(`${name} is outdated. Run node _scripts/android/icons.mjs`)
      process.exitCode = 1
    }
  } else {
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, content)
    console.log(`Wrote ${name} (${content.length} bytes)`)
  }
}
