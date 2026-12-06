import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { createLinuxDesktopEntry } from '../../src/main/linuxDesktopEntry.js'

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'desktop-entry-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const executable = join(root, 'opt', 'App', 'app')
  await mkdir(join(root, 'opt', 'App'), { recursive: true })
  await writeFile(executable, '')
  await mkdir(join(root, 'bin'))
  await symlink(executable, join(root, 'bin', 'app'))
  await mkdir(join(root, 'system', 'applications'), { recursive: true })
  const environment = {
    XDG_DATA_HOME: join(root, 'home'),
    XDG_DATA_DIRS: join(root, 'system'),
    PATH: join(root, 'bin'),
  }
  const installed = join(root, 'system', 'applications', 'app.desktop')
  const target = join(root, 'home', 'applications', 'app.desktop')
  const desktopEntry = createLinuxDesktopEntry({ desktopName: 'app.desktop', executablePath: executable, environment })
  return { root, executable, installed, target, desktopEntry }
}

test('the installed desktop entry gets the app icon until it is reset', { skip: process.platform === 'win32' }, async t => {
  const { installed, target, desktopEntry } = await setup(t)
  await writeFile(installed, [
    '[Desktop Entry]',
    'Name=App',
    'Exec=app %U',
    'Icon=app',
    'Icon[de]=app',
    '',
    '[Desktop Action new-window]',
    'Exec=app --new-window',
    'Icon=window-new',
  ].join('\n'))

  await desktopEntry.apply('/data/app-icon-1.png')
  const override = await readFile(target, 'utf8')
  const [main, action] = override.split('[Desktop Action new-window]').map(group => group.split('\n').filter(Boolean))
  assert.deepEqual(main.filter(line => /^(Exec|Icon|TryExec)\b/.test(line)).sort(), ['Exec=app %U', 'Icon=/data/app-icon-1.png', 'TryExec=app'])
  assert.deepEqual(action, ['Exec=app --new-window', 'Icon=window-new'])

  await desktopEntry.apply(null)
  await assert.rejects(readFile(target), { code: 'ENOENT' })
})

test('desktop entries of the user and of other programs stay as they are', { skip: process.platform === 'win32' }, async t => {
  const { installed, target, desktopEntry } = await setup(t)
  await writeFile(installed, '[Desktop Entry]\nExec=/usr/lib/electron/electron /usr/lib/app\nIcon=app\n')
  await desktopEntry.apply('/data/app-icon-1.png')
  await assert.rejects(readFile(target), { code: 'ENOENT' })

  await writeFile(installed, '[Desktop Entry]\nExec=app\nIcon=app\n')
  await mkdir(join(target, '..'), { recursive: true })
  const own = '[Desktop Entry]\nExec=app --profile work\nIcon=my-icon\n'
  await writeFile(target, own)
  await desktopEntry.apply('/data/app-icon-1.png')
  assert.equal(await readFile(target, 'utf8'), own)
  await desktopEntry.apply(null)
  assert.equal(await readFile(target, 'utf8'), own)
})

test('another build leaves the installed app\'s desktop entry copy alone', { skip: process.platform === 'win32' }, async t => {
  const { installed, target, desktopEntry, root } = await setup(t)
  await writeFile(installed, '[Desktop Entry]\nExec=app\nIcon=app\n')
  await desktopEntry.apply('/data/app-icon-1.png')
  const override = await readFile(target, 'utf8')

  const otherExecutable = join(root, 'dev', 'electron')
  await mkdir(join(root, 'dev'))
  await writeFile(otherExecutable, '')
  const other = createLinuxDesktopEntry({
    desktopName: 'app.desktop',
    executablePath: otherExecutable,
    environment: { XDG_DATA_HOME: join(root, 'home'), XDG_DATA_DIRS: join(root, 'system'), PATH: join(root, 'bin') },
  })
  await other.apply(null)
  assert.equal(await readFile(target, 'utf8'), override)
  await other.apply('/data/app-icon-2.png')
  assert.equal(await readFile(target, 'utf8'), override)
})

test('a launcher script that starts the app with a shared Electron gets the app icon', { skip: process.platform === 'win32' }, async t => {
  const { root, executable, installed, target } = await setup(t)
  const appPath = join(root, 'lib', 'app', 'app.asar')
  await mkdir(join(root, 'lib', 'app'), { recursive: true })
  await writeFile(join(root, 'bin', 'launcher'), `#!/bin/sh\nexec electron ${appPath} "$@"\n`)
  await writeFile(installed, '[Desktop Entry]\nExec=launcher %U\nIcon=app\n')
  const environment = { XDG_DATA_HOME: join(root, 'home'), XDG_DATA_DIRS: join(root, 'system'), PATH: join(root, 'bin') }

  const otherApp = createLinuxDesktopEntry({ desktopName: 'app.desktop', executablePath: executable, appPath: join(root, 'lib', 'other.asar'), environment })
  assert.equal(await otherApp.isAvailable(), false)
  await otherApp.apply('/data/app-icon-1.png')
  await assert.rejects(readFile(target), { code: 'ENOENT' })

  const desktopEntry = createLinuxDesktopEntry({ desktopName: 'app.desktop', executablePath: executable, appPath, environment })
  // A launcher that only mentions the app, or starts a copy next to it, starts another installation.
  await writeFile(join(root, 'bin', 'launcher'), `#!/bin/sh\n# Moved from ${appPath}\nexec electron ${appPath}.old "$@"\n`)
  assert.equal(await desktopEntry.isAvailable(), false)
  await writeFile(join(root, 'bin', 'launcher'), `#!/bin/sh\nexec electron ${appPath}.old "$@" # ${appPath}\n`)
  assert.equal(await desktopEntry.isAvailable(), false)
  await writeFile(join(root, 'bin', 'launcher'), `#!/bin/sh\necho ${appPath}\nexec electron ${appPath}.old "$@"\n`)
  assert.equal(await desktopEntry.isAvailable(), false)
  await writeFile(join(root, 'bin', 'launcher'), `#!/bin/sh\nexec electron "${appPath}".old "$@"\n`)
  assert.equal(await desktopEntry.isAvailable(), false)
  await writeFile(join(root, 'bin', 'launcher'), `#!/bin/sh\nexec electron ${appPath} "$@"\n`)
  assert.equal(await desktopEntry.isAvailable(), true)
  await writeFile(join(root, 'bin', 'launcher'), `#!/bin/sh\nELECTRON_IS_DEV=0 /usr/bin/electron45 '${appPath}' "$@"\n`)
  assert.equal(await desktopEntry.isAvailable(), true)
  await desktopEntry.apply('/data/app-icon-1.png')
  const override = await readFile(target, 'utf8')
  assert.match(override, /^Icon=\/data\/app-icon-1\.png$/m)
  assert.match(override, /^TryExec=launcher$/m)
  await desktopEntry.apply(null)
  await assert.rejects(readFile(target), { code: 'ENOENT' })
})

test('apps that share an Electron leave each other\'s desktop entry copies alone', { skip: process.platform === 'win32' }, async t => {
  const { root, executable, installed, target } = await setup(t)
  const appPath = join(root, 'lib', 'app', 'app.asar')
  const otherAppPath = join(root, 'lib', 'other', 'app.asar')
  await mkdir(join(root, 'lib', 'app'), { recursive: true })
  await mkdir(join(root, 'lib', 'other'), { recursive: true })
  await writeFile(appPath, '')
  await writeFile(otherAppPath, '')
  await writeFile(join(root, 'bin', 'launcher'), `#!/bin/sh\nexec electron ${appPath} "$@"\n`)
  await writeFile(installed, '[Desktop Entry]\nExec=launcher %U\nIcon=app\n')
  const environment = { XDG_DATA_HOME: join(root, 'home'), XDG_DATA_DIRS: join(root, 'system'), PATH: join(root, 'bin') }
  const desktopEntry = createLinuxDesktopEntry({ desktopName: 'app.desktop', executablePath: executable, appPath, environment })
  await desktopEntry.apply('/data/app-icon-1.png')
  const override = await readFile(target, 'utf8')

  const other = createLinuxDesktopEntry({ desktopName: 'app.desktop', executablePath: executable, appPath: otherAppPath, environment })
  assert.equal(await other.isAvailable(), false)
  await other.apply(null)
  assert.equal(await readFile(target, 'utf8'), override)
})
