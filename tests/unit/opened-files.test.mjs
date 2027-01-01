import assert from 'node:assert/strict'
import test from 'node:test'

import { createFileCollector, getFileArgs } from '../../src/main/openedFiles.js'

test('only media files among the arguments open', { skip: process.platform === 'win32' }, () => {
  assert.deepEqual(getFileArgs([
    '/opt/player.mkv', '/media/clip.mkv', 'relative.mp3', 'file:///media/two%20words.mp4', '--flag=/media/flag.mp4',
    'https://example.com/clip.mp4', 'opentubex://https://example.com/clip.mp4', 'opentubex:https://example.com/clip.mp4', 'file://%', '/media/notes.txt', '/media', 'Part: one.mkv',
  ], '/work'), ['/media/clip.mkv', '/work/relative.mp3', '/media/two words.mp4', '/work/Part: one.mkv'])
})

test('files that arrive one by one open together', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  /** @type {string[][]} */
  const opened = []
  const collect = createFileCollector(paths => opened.push(paths))
  collect(['/media/1.mp4'])
  t.mock.timers.tick(300)
  collect(['/media/2.mp4'])
  t.mock.timers.tick(1000)
  collect(['/media/3.mp4'])
  t.mock.timers.tick(1000)
  assert.deepEqual(opened, [['/media/1.mp4', '/media/2.mp4'], ['/media/3.mp4']])
})
