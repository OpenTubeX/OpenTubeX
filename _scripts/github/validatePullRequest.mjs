// Checks that a pull request fills in .github/PULL_REQUEST_TEMPLATE.md and has a release note or
// does not need one. Runs from the Validate Pull Request workflow with the event payload's path.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import {
  isReleaseNoteFile,
  parseReleaseNoteFile,
  validateReleaseNoteImages,
  validateReleaseNoteRequirement,
} from '../release/releaseNotes.mjs'

const TEMPLATE_PATH = '.github/PULL_REQUEST_TEMPLATE.md'
// Screenshots and Additional context are optional.
const REQUIRED_SECTIONS = ['Pull Request Type', 'Related issue', 'Description', 'Release note', 'Testing']
const FILLED_SECTIONS = new Set(['Description', 'Testing'])
const CHECKED_BOX_PATTERN = /^\s*-\s*\[[xX]\]\s+\S/m

function readSections(body) {
  const sections = new Map()
  let current = null

  for (const line of body.replace(/<!--[\s\S]*?(?:-->|$)/g, '').split(/\r?\n/)) {
    const heading = line.match(/^##\s+(.+?)\s*#*\s*$/)

    if (heading) {
      current = heading[1].toLowerCase()
      sections.set(current, sections.get(current) ?? '')
    } else if (current !== null) {
      sections.set(current, `${sections.get(current)}${line}\n`)
    }
  }

  return sections
}

export function validatePullRequestTemplate(body) {
  const sections = readSections(body)
  const missing = REQUIRED_SECTIONS.filter((name) => !sections.has(name.toLowerCase()))

  if (missing.length > 0) {
    throw new Error(`Use the pull request template (${TEMPLATE_PATH}). The description lacks these sections: ${missing.join(', ')}.`)
  }

  const errors = []

  if (!CHECKED_BOX_PATTERN.test(sections.get('pull request type'))) {
    errors.push('Check the pull request type in the "Pull Request Type" section.')
  }

  for (const name of FILLED_SECTIONS) {
    if (sections.get(name.toLowerCase()).trim() === '') {
      errors.push(`Fill in the "${name}" section.`)
    }
  }

  if (errors.length > 0) { throw new Error(errors.join('\n')) }
}

function readPullRequestFiles(repository, number) {
  return execFileSync('gh', [
    'api',
    '--paginate',
    `repos/${repository}/pulls/${number}/files`,
    '--jq',
    '.[] | [.status, .filename] | @tsv',
  ], {
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  }).split('\n').filter(Boolean).map((line) => {
    const [status, filename] = line.split('\t')

    return { status, filename }
  })
}

async function validateReleaseNotes(event, files) {
  const pullRequest = event.pull_request
  // The workflow checks out the base branch, so read the changed notes from the pull request.
  const headRepository = pullRequest.head.repo?.full_name ?? event.repository.full_name
  const errors = []
  const notes = []

  for (const { status, filename } of files) {
    if (status === 'removed' || !isReleaseNoteFile(filename)) { continue }

    const content = execFileSync('gh', [
      'api',
      '-H',
      'Accept: application/vnd.github.raw',
      `repos/${headRepository}/contents/${filename.split('/').map(encodeURIComponent).join('/')}?ref=${pullRequest.head.sha}`,
    ], {
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
    })

    try {
      notes.push({ file: filename, ...parseReleaseNoteFile(content) })
    } catch (error) {
      errors.push(`${filename}: ${error.message}`)
    }
  }

  if (errors.length > 0) { throw new Error(errors.join('\n')) }

  await validateReleaseNoteImages(notes)
}

async function main() {
  const [eventPath] = process.argv.slice(2)

  if (!eventPath) { throw new Error('Usage: validatePullRequest.mjs EVENT_PATH') }

  const event = JSON.parse(fs.readFileSync(eventPath, 'utf8'))
  const pullRequest = event.pull_request

  if (!pullRequest) { throw new Error('The event does not contain a pull request.') }

  const body = pullRequest.body ?? ''
  const files = readPullRequestFiles(event.repository.full_name, pullRequest.number)
  const errors = []

  for (const check of [
    () => validatePullRequestTemplate(body),
    () => validateReleaseNoteRequirement(body, files.filter(({ status }) => status !== 'removed').map(({ filename }) => filename)),
    () => validateReleaseNotes(event, files),
  ]) {
    try {
      await check()
    } catch (error) {
      errors.push(error.message)
    }
  }

  if (errors.length > 0) { throw new Error(errors.join('\n')) }

  console.log('The pull request follows the template and has a release note or does not need one.')
}

const isMainModule = process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isMainModule) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
