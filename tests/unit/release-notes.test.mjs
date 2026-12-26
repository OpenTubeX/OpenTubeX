import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  formatReferences,
  listChangedReleaseNotes,
  listReleaseNoteHistory,
  parseReleaseNoteFile,
  renderReleaseNotes,
  selectPullRequests,
  validateDownloadedImageUrl,
  validateReleaseNoteImages,
} from '../../_scripts/release/releaseNotes.mjs'

function noteFile({ frontMatter = 'category: improvement', note = 'Adds a compact player.', images = '' } = {}) {
  return `---\n${frontMatter}\n---\n\n${note}\n${images ? `\n${images}\n` : ''}`
}

function note(overrides = {}) {
  return {
    category: 'improvement',
    file: 'release-notes/compact-player.md',
    images: [],
    note: 'Adds a compact player.',
    platforms: [],
    references: [],
    ...overrides,
  }
}

function png(width, height) {
  const buffer = Buffer.alloc(24)

  Buffer.from('\x89PNG\r\n\x1a\n', 'binary').copy(buffer)
  buffer.writeUInt32BE(width, 16)
  buffer.writeUInt32BE(height, 20)

  return buffer
}

test('a release note file is parsed with its category, platforms, and images', () => {
  assert.deepEqual(parseReleaseNoteFile(noteFile({
    frontMatter: 'category: highlight\nplatforms: [android, desktop]',
    images: '![Compact player](https://github.com/user-attachments/assets/example)\n![Queue and player](https://github.com/user-attachments/assets/second)',
  })), {
    category: 'highlight',
    images: [{
      alt: 'Compact player',
      url: 'https://github.com/user-attachments/assets/example',
    }, {
      alt: 'Queue and player',
      url: 'https://github.com/user-attachments/assets/second',
    }],
    note: 'Adds a compact player.',
    platforms: ['android', 'linux', 'macos', 'windows'],
  })
})

test('notes list Apple TV to reach it, and leave out the other platforms when they list them all', () => {
  assert.throws(
    () => parseReleaseNoteFile(noteFile({ frontMatter: 'category: fix\nplatforms: [android, ios, desktop, web]' })),
    /Leave out platforms when the change affects every platform but Apple TV/,
  )
  assert.deepEqual(
    parseReleaseNoteFile(noteFile({ frontMatter: 'category: fix\nplatforms: [android, ios, desktop, web, tvos]' })).platforms,
    ['android', 'ios', 'tvos', 'linux', 'macos', 'windows', 'web'],
  )
})

test('initial image URLs must use HTTPS and a GitHub host', () => {
  for (const url of ['http://github.com/user-attachments/assets/example', 'https://example.com/image.png']) {
    assert.throws(
      () => parseReleaseNoteFile(noteFile({ images: `<img src="${url}" alt="Screenshot">` })),
      /must be hosted by GitHub/,
    )
  }
})

test('GitHub image storage redirects are accepted narrowly', () => {
  for (const hostname of [
    'github-production-user-asset-6210df.s3.amazonaws.com',
    'release-assets.githubusercontent.com',
  ]) {
    assert.equal(
      validateDownloadedImageUrl(`https://${hostname}/image.png`).hostname,
      hostname,
    )
  }

  assert.throws(
    () => validateDownloadedImageUrl('https://untrusted-bucket.s3.amazonaws.com/image.png'),
    /must be hosted by GitHub/,
  )
  assert.throws(
    () => validateDownloadedImageUrl('https://release-assets.githubusercontent.com.example.com/image.png'),
    /must be hosted by GitHub/,
  )
})

test('release notes render under their categories in creation order with platform labels', async () => {
  const result = await renderReleaseNotes([
    note({ category: 'fix', createdAt: 3, note: 'Fixed videos failing to load.', references: [44] }),
    note({
      category: 'highlight',
      createdAt: 2,
      images: [
        { alt: 'Screenshot', url: 'https://github.com/user-attachments/assets/example' },
        { alt: '', url: 'https://github.com/user-attachments/assets/second' },
      ],
      references: [40, 41, 42],
    }),
    note({ createdAt: 5, note: 'Adds keyboard shortcuts.', platforms: ['linux', 'macos', 'windows'], references: [43] }),
    note({ createdAt: 4, note: 'Shared links open in the app.', platforms: ['android', 'ios'] }),
    note({ category: 'fix', createdAt: 7, note: 'Fixed sign-in.', platforms: ['android', 'ios', 'tvos', 'linux', 'macos', 'windows', 'web'] }),
    note({ category: 'feature', createdAt: 6, note: 'Adds a sleep timer.', references: [45] }),
  ], {
    loadImage: async () => png(800, 600),
  })

  assert.equal(result, `## Highlights

- Adds a compact player. (#40, #41, #42)
  <img src="https://github.com/user-attachments/assets/example" alt="Screenshot" width="400">
  <img src="https://github.com/user-attachments/assets/second" alt="Adds a compact player." width="400">

## New features

- Adds a sleep timer. (#45)

## Improvements

- **Android, iOS:** Shared links open in the app.
- **Desktop:** Adds keyboard shortcuts. (#43)

## Fixed bugs

- Fixed videos failing to load. (#44)
- **Also on Apple TV:** Fixed sign-in.
`)
})

test('a note\'s history lists only the target branch commits that changed it', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'release-notes-'))
  t.after(() => rmSync(cwd, { force: true, recursive: true }))
  const git = (...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' }).trim()
  const commit = (file, message) => {
    writeFileSync(join(cwd, file), message)
    git('add', '.')
    git('commit', '-m', message)
  }

  git('init', '-b', 'development')
  mkdirSync(join(cwd, 'release-notes'))
  commit('base.txt', 'Base')
  // Branched before the note was added, so its merge leaves the note unchanged.
  git('checkout', '-b', 'unrelated')
  commit('unrelated.txt', 'Unrelated change')
  git('checkout', 'development')
  git('checkout', '-b', 'feature')
  commit('release-notes/feature.md', 'Add the note')
  git('checkout', 'development')
  git('merge', '--no-ff', '-m', 'Merge feature', 'feature')
  const featureMerge = git('rev-parse', 'HEAD')
  git('merge', '--no-ff', '-m', 'Merge unrelated', 'unrelated')

  assert.deepEqual(listReleaseNoteHistory('release-notes/feature.md', { cwd }).commits, [featureMerge])
  assert.deepEqual([...listChangedReleaseNotes({ cwd })].map(([oid, notes]) => [oid, [...notes]]), [[featureMerge, ['release-notes/feature.md']]])
})

test('a note restored after an unpublished release keeps its history until the release is published', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'release-notes-'))
  t.after(() => rmSync(cwd, { force: true, recursive: true }))
  let date = ''
  const git = (...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  }).trim()
  const commit = (message, commitDate) => {
    date = commitDate
    git('add', '--all')
    git('commit', '-m', message)
    return git('rev-parse', 'HEAD')
  }
  const file = 'release-notes/feature.md'

  git('init', '-b', 'development')
  mkdirSync(join(cwd, 'release-notes'))
  writeFileSync(join(cwd, file), 'Original note')
  const added = commit('Add the note', '2026-11-01T00:00:00Z')
  rmSync(join(cwd, file))
  const release = commit('Bump version', '2026-11-02T00:00:00Z')
  git('tag', 'v1.0.0-nightly-1')
  writeFileSync(join(cwd, file), 'Original note')
  const restored = commit('Restore the note', '2026-11-03T00:00:00Z')

  assert.deepEqual(listReleaseNoteHistory(file, { cwd }), {
    commits: [restored, release, added],
    createdAt: Date.parse('2026-11-01T00:00:00Z') / 1000,
  })

  // Once the release is published, the file name holds a new note.
  git('tag', 'v1.0.0-beta', release)

  assert.deepEqual(listReleaseNoteHistory(file, { cwd }), {
    commits: [restored],
    createdAt: Date.parse('2026-11-03T00:00:00Z') / 1000,
  })
})

test('a pull request merged with a merge commit is credited only for that commit', () => {
  const pullRequest = (number, mergeCommit, parents) => ({
    baseRefName: 'development',
    baseRepository: { nameWithOwner: 'OpenTubeX/OpenTubeX' },
    mergeCommit: { oid: mergeCommit, parents: { totalCount: parents } },
    mergedAt: '2026-11-05T10:37:50Z',
    number,
  })
  const sync = pullRequest(2649, 'merge', 2)
  const squash = pullRequest(2620, 'squash', 1)
  const response = {
    data: {
      repository: {
        commit0: { associatedPullRequests: { nodes: [sync] }, oid: 'merge' },
        commit1: { associatedPullRequests: { nodes: [sync] }, oid: 'direct' },
        commit2: { associatedPullRequests: { nodes: [squash] }, oid: 'squash' },
      },
    },
  }

  const selected = selectPullRequests([response], { repository: 'OpenTubeX/OpenTubeX', target: 'development' })

  assert.deepEqual([...selected].map(([alias, pullRequests]) => [alias, [...pullRequests.keys()]]), [
    ['commit0', [2649]],
    ['commit2', [2620]],
  ])
})

test('a pull request that changed several notes links its issues only through notes it changed alone', () => {
  const pullRequest = (number, mergedAt, issues) => ({ closingIssuesReferences: { nodes: issues.map((issue) => ({ number: issue })) }, mergedAt, number })
  const batch = pullRequest(3317, '2026-11-18T05:07:09Z', [3289, 3296])
  const followUp = pullRequest(3356, '2026-11-19T00:00:00Z', [3347])
  const notesByPullRequest = new Map([
    [3317, new Set(['release-notes/a.md', 'release-notes/b.md'])],
    [3356, new Set(['release-notes/a.md'])],
  ])

  assert.deepEqual(formatReferences([batch, followUp], notesByPullRequest), [3347, 3317, 3356])
})

test('a release without release notes is rejected', async () => {
  await assert.rejects(renderReleaseNotes([]), /No release notes were found in release-notes/)
})

test('nightly releases can render a fallback when there are no release notes', async () => {
  const result = await renderReleaseNotes([], {
    emptyMessage: 'No noteworthy changes since the latest release.',
  })

  assert.equal(result, 'No noteworthy changes since the latest release.\n')
})

test('pull requests are rejected when a note image cannot be downloaded the way the release downloads it', async () => {
  const notes = [
    note({ images: [{ alt: 'Public', url: 'https://github.com/user-attachments/assets/public' }] }),
    note({
      file: 'release-notes/data-settings.md',
      images: [{
        alt: 'Private',
        url: 'https://github.com/user-attachments/assets/public',
        lightUrl: 'https://github.com/user-attachments/assets/private',
      }],
    }),
  ]
  const loadImage = async (url) => {
    if (url.href.endsWith('/private')) { throw new Error('Could not download release note image (404).') }
    return png(800, 600)
  }

  await assert.rejects(validateReleaseNoteImages(notes, loadImage), {
    message: 'release-notes/data-settings.md: Could not download release note image (404).',
  })
  await validateReleaseNoteImages(notes.slice(0, 1), loadImage)
})

test('nightly releases omit images that cannot be processed', async () => {
  const imageErrors = []
  const result = await renderReleaseNotes([note({
    images: [{ alt: 'Screenshot', url: 'https://github.com/user-attachments/assets/example' }],
    references: [42],
  })], {
    loadImage: async () => { throw new Error('Image unavailable.') },
    onImageError: (error) => imageErrors.push(error),
  })

  assert.equal(result, `## Improvements

- Adds a compact player. (#42)
`)
  assert.equal(imageErrors.length, 1)
  assert.match(imageErrors[0].message, /compact-player\.md: Image unavailable/)
})
