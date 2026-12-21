import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
// Looked up on each call, so tests can mock the timers
import timers from 'node:timers/promises'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { toMarkdown } from 'mdast-util-to-markdown'
import { gfmFromMarkdown, gfmToMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'
import { toHast } from 'mdast-util-to-hast'
import { raw } from 'hast-util-raw'
import { fromHtml } from 'hast-util-from-html'
import { visit, SKIP } from 'unist-util-visit'
import { VFile } from 'vfile'
import { escapeAttribute } from 'entities'
import { parseSrcset, stringifySrcset } from 'srcset'
import { issueForms } from './gitlabIssueTemplates.mjs'
import { stripHtmlComments } from './issueTriageCommon.mjs'

const project = 'opentubex/OpenTubeX'
// GitLab serves uploads through the stable project ID, not the repository path.
const uploadsUrl = 'https://gitlab.com/-/project/85121418/uploads/'
const repository = 'OpenTubeX/OpenTubeX'
// GitLab rate-limits GitHub's image proxy, so images are copied to GitHub.
const mediaRepository = 'OpenTubeX/media'
const mediaRelease = 'gitlab-uploads'
const imageExtensions = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif']
// The sync posted as github-actions[bot] and the d3sox GitLab account before it had its own bots.
const githubBots = ['opentubex-gitlab-sync[bot]', 'github-actions[bot]']
const formerGitlabAuthor = 3150127
const prefix = 'opentubex-sync'
const marker = (kind, id) => `<!-- ${prefix}:${kind}:${id} -->`
class SyncError extends Error {}
class HttpError extends SyncError {
  constructor(message, response) {
    super(message)
    this.status = response.status
    // GitLab.com allows 60 note requests per minute and reports when the quota resets.
    if (response.status === 429) this.retryAfter = Number(response.headers?.get('retry-after') ?? 60)
  }
}
const transient = status => status === 429 || status >= 500

// GitLab.com intermittently drops connections or times out, and GitHub
// sometimes answers with 5xx, so idempotent requests are retried. Network
// errors only report their kind, never content.
async function retrying(retryDelay, label, request) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await request()
    } catch (error) {
      if (error instanceof HttpError ? !transient(error.status) : error instanceof SyncError) throw error
      // A rate-limited request was rejected, so even a POST can be repeated.
      const limited = error.retryAfter >= 0 && error.retryAfter <= 300
      if ((!retryDelay && !limited) || attempt === 3) {
        if (error instanceof SyncError) throw error
        throw new SyncError(`${label}: ${error.name}${error.cause?.code ? ` ${error.cause.code}` : ''}`)
      }
      // Retry-After is rounded, so wait one more second to land after the reset.
      await timers.setTimeout(limited ? (error.retryAfter + 1) * 1000 : retryDelay * attempt)
    }
  }
}

function markedId(body, kind) {
  return body?.match(new RegExp(`^<!-- ${prefix}:${kind}:(\\d+) -->`))?.[1]
}

function linkedState(body) {
  return body?.match(/^<!-- opentubex-sync:state:(opened|closed) -->$/m)?.[1]
}

function linkBody(issue, state) {
  return `${marker('link', issue.number)}\n<!-- ${prefix}:state:${state} -->\nThis report is tracked on [GitHub](${issue.html_url}). Comments, comment edits, and status changes are mirrored both ways. Edit this GitLab report to update its GitHub title and description. Triage is managed on GitHub.`
}

const parse = body => fromMarkdown(body, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] })

function text(node) {
  const parts = []
  visit(node, ['text', 'inlineCode'], child => { parts.push(child.value) })
  return parts.join('').replace(/\s+/g, ' ').trim().toLowerCase()
}

// The GitLab templates render each form field as a `### Label` section.
const fieldLabel = field => field.attributes.label.trim().toLowerCase()
const forms = issueForms().map(form => ({
  ...form,
  required: form.body
    .filter(field => field.validations?.required || field.attributes.options?.some(option => option.required))
    .map(fieldLabel),
}))

// The form whose required sections all appear in a GitLab report.
function reportForm(tree) {
  const headings = new Set()
  visit(tree, 'heading', node => { headings.add(text(node)) })
  return forms.find(form => form.required.every(heading => headings.has(heading)))
}

export function usesTemplate(description) {
  return Boolean(reportForm(parse(description ?? '')))
}

// The type labels GitHub reports get during triage, which skips the sync's issues.
const formLabels = { Bug: 'bug', Feature: 'enhancement' }

/**
 * Renders a report filled in from a GitLab template the way GitHub renders a submitted
 * issue form: fields in form order, without help comments, dropdowns as a comma-separated
 * list of the checked options, and empty fields as "_No response_". The issue labeler
 * and type detection then treat it like a GitHub report.
 */
export function formatReport(description) {
  description ??= ''
  const tree = parse(description)
  const form = reportForm(tree)
  if (!form) return description
  const fields = form.body.filter(field => field.type !== 'markdown')
  const intro = new Set(form.body.filter(field => field.type === 'markdown')
    .flatMap(field => parse(field.attributes.value).children.map(text)))
  const preamble = []
  const sections = new Map()
  let current = preamble
  for (const node of tree.children) {
    const field = node.type === 'heading' && fields.find(field => fieldLabel(field) === text(node) && !sections.has(field))
    if (field) sections.set(field, current = [])
    else current.push(node)
  }
  const source = node => node.type === 'html'
    ? stripHtmlComments(node.value).trim()
    : description.slice(node.position.start.offset, node.position.end.offset)
  const join = nodes => nodes.map(source).filter(Boolean).join('\n\n')
  const optionText = node => text(node).replace(/ \(required\)$/, '')
  const render = (field, nodes = []) => {
    const { type, attributes } = field
    if (type !== 'checkboxes' && type !== 'dropdown') return join(nodes) || '_No response_'
    const options = attributes.options.map(option => type === 'checkboxes' ? option.label : option)
    const optionTexts = options.map(option => optionText(parse(option)))
    const checked = new Set()
    // Text the form has no place for, such as added items, stays below the options.
    const other = []
    for (const node of nodes) {
      if (node.type !== 'list' || !node.children.some(item => typeof item.checked === 'boolean')) {
        other.push(node)
        continue
      }
      for (const item of node.children) {
        const index = optionTexts.indexOf(optionText(item))
        if (index === -1) other.push(item)
        else if (item.checked) checked.add(index)
      }
    }
    const value = type === 'checkboxes'
      ? options.map((option, index) => `- [${checked.has(index) ? 'x' : ' '}] ${option}`).join('\n')
      : options.filter((_, index) => checked.has(index)).join(', ')
    return [value, join(other)].filter(Boolean).join('\n\n') || '_No response_'
  }
  return [
    join(preamble.filter(node => !intro.has(text(node)))),
    ...fields.map(field => `### ${field.attributes.label}\n\n${render(field, sections.get(field))}`),
  ].filter(Boolean).join('\n\n')
}

export function reportLabels(description) {
  const label = formLabels[reportForm(parse(description ?? ''))?.type]
  return label ? [label] : []
}

function rejectionBody(source) {
  const names = issueForms().map(form => `"${form.name}"`).join(' or ')
  return `${marker('template', source.iid)}\nThis report does not use an issue template, so it was closed and not copied to [GitHub](https://github.com/${repository}/issues), where OpenTubeX tracks issues. Edit the description, choose the ${names} template from the template dropdown, fill it in, and reopen this report. Questions and discussions belong in [GitHub Discussions](https://github.com/${repository}/discussions?discussions_q=).`
}

const serialize = node => toMarkdown(node, { extensions: [gfmToMarkdown()], unsafe: [{ character: '|' }] }).trimEnd()

// Libraries parse Markdown and embedded HTML; source edits preserve untouched text.
function markdown(body, transform) {
  const tree = fromMarkdown(body, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] })
  const htmlStarts = new Map()
  visit(tree, 'html', node => {
    visit(fromHtml(node.value, { fragment: true }), 'element', element => {
      if (element.position) htmlStarts.set(node.position.start.offset + element.position.start.offset, element.tagName)
    })
  })
  const html = toHast(tree, { allowDangerousHtml: true })
  const links = new Map()
  visit(html, 'element', node => {
    if (node.tagName === 'a' && node.position) links.set(node.position.start.offset, node.properties)
  })
  const protectedHtml = []
  visit(raw(html, { file: new VFile(body) }), 'element', node => {
    if (['a', 'code', 'pre', 'script', 'style', 'textarea'].includes(node.tagName) && htmlStarts.get(node.position?.start.offset) === node.tagName) protectedHtml.push(node.position)
  })
  const edits = []
  visit(tree, (node, index, parent) => {
    if (!node.position) return
    const { start, end } = node.position
    if (['code', 'inlineCode'].includes(node.type)) return SKIP
    if (['text', 'link', 'linkReference', 'image'].includes(node.type) && protectedHtml.some(region => start.offset >= region.start.offset && end.offset <= region.end.offset)) return SKIP
    if (node.type === 'linkReference' && links.has(start.offset)) {
      const { href, title } = links.get(start.offset)
      node = { ...node, type: 'link', url: href, title: title ?? null }
    }
    const original = body.slice(start.offset, end.offset)
    const replacement = transform(node, original, index, parent)
    if (replacement != null && replacement !== original) edits.push({ start: start.offset, end: end.offset, replacement })
    if (['html', 'image', 'imageReference', 'definition', 'link', 'linkReference'].includes(node.type)) return SKIP
  })
  for (const edit of edits.reverse()) body = body.slice(0, edit.start) + edit.replacement + body.slice(edit.end)
  return body
}

export function content(body = '', fromGitlab = false, mirrored = () => {}) {
  const upload = url => fromGitlab && url.startsWith('/uploads/') ? mirrored(url) ?? uploadsUrl + url.slice('/uploads/'.length) : url
  return markdown(body ?? '', (node, original, index, parent) => {
    if (node.type === 'html') {
      const html = fromHtml(original, { fragment: true, verbose: true })
      const edits = []
      visit(html, element => {
        if (element.type === 'comment' && element.value.trimStart().startsWith(`${prefix}:`)) {
          edits.push({ ...element.position, replacement: '' })
        }
        for (const key of ['src', 'href', 'poster', 'srcSet']) {
          const value = element.properties?.[key]
          const position = element.data?.position?.properties[key]
          if (typeof value !== 'string' || !position) continue
          const candidates = key === 'srcSet' ? parseSrcset(value) : [{ url: value }]
          if (!candidates.some(({ url }) => upload(url) !== url)) continue
          const updated = candidates.map(candidate => ({ ...candidate, url: upload(candidate.url) }))
          const attribute = key === 'srcSet' ? stringifySrcset(updated) : updated[0].url
          edits.push({ ...position, replacement: `${key.toLowerCase()}="${escapeAttribute(attribute)}"` })
        }
      })
      for (const { start, end, replacement } of edits.sort((a, b) => b.start.offset - a.start.offset)) {
        original = original.slice(0, start.offset) + replacement + original.slice(end.offset)
      }
      return original
    }
    if (node.url) {
      const url = upload(node.url)
      // GitLab video embeds use image nodes; GitHub needs a normal link.
      const video = fromGitlab && node.type === 'image' && URL.canParse(url, 'https://gitlab.com') && ['mp4', 'm4v', 'mov', 'webm', 'ogv'].includes(new URL(url, 'https://gitlab.com').pathname.split('.').at(-1).toLowerCase())
      if (video) return serialize({ type: 'link', url, title: node.title, children: [{ type: 'text', value: node.alt || 'Video' }] })
      if (url !== node.url) return serialize({ ...node, url })
    }
    if (node.type === 'text') {
      // GitLab matches command names with Unicode case folding after deleting \r.
      if (!fromGitlab) return original.replace(/^( {0,3})\/(?=[\p{L}\p{N}_]+(?:\s|$))/gmu, '$1&#47;')
      // These attributes are GitLab-specific image metadata, not Markdown grammar.
      if (parent?.children[index - 1]?.type === 'image') original = original.replace(/^\{[ \t]*(?:(?:width|height)=(["']?)\d+(?:px|%)?\1[ \t]*)+\}/, '')
      return original.replace(/(^|[(<"'\s])\/uploads\//g, `$1${uploadsUrl}`)
    }
  })
}

function githubBody(header, body) {
  const available = 65536 - header.length - 2
  if (body.length <= available) return `${header}\n\n${body}`
  const notice = '> Truncated to fit GitHub. Read the full text at the original GitLab link above.\n\n'
  // UTF-16 length is conservative for astral characters; never split a surrogate pair.
  const excerpt = body.slice(0, available - notice.length).replace(/[\uD800-\uDBFF]$/, '')
  return `${header}\n\n${notice}${excerpt}`
}

function issueBody(issue, references, mirrored) {
  const header = `${marker('issue', issue.iid)}\nReported by ${content(issue.author.username)} on [GitLab](${issue.web_url}).`
  return githubBody(header, references(content(formatReport(issue.description), true, mirrored), 'gitlab'))
}

function commentBody(comment, side, issue, references, mirrored) {
  const gitlab = side === 'gitlab'
  const author = gitlab ? comment.author.username : comment.user.login
  const url = gitlab ? `${issue.web_url}#note_${comment.id}` : comment.html_url
  const header = `${marker(side, comment.id)}\n${content(author)} on [${gitlab ? 'GitLab' : 'GitHub'}](${url}):`
  const body = references(content(comment.body, gitlab, mirrored), side)
  // GitLab drops trailing whitespace, so an untrimmed copy would never compare as unchanged.
  return gitlab ? githubBody(header, body) : `${header}\n\n${body}`.trimEnd()
}

function referenceResolver(sources, targets) {
  const gitlab = new Map(sources.filter(issue => issue.confidential === false).map(issue => [`#${issue.iid}`, issue]))
  const gitlabReferences = new Map([...gitlab].map(([reference, item]) => [item.web_url, reference]))
  const github = new Map(targets.map(issue => [`#${issue.number}`, issue]))
  const counterparts = new Map()
  const pair = (source, target) => {
    counterparts.set(source.web_url, target)
    counterparts.set(target.html_url, source)
    github.set(`#${target.number}`, target)
  }
  for (const target of targets) {
    const source = !target.pull_request && githubBots.includes(target.user.login) && gitlab.get(`#${markedId(target.body, 'issue')}`)
    if (source) pair(source, target)
  }
  // GitLab's importer renumbers issues. A unique issue title is evidence of
  // a match; equal numbers are not.
  for (const source of gitlab.values()) {
    if (source.imported_from !== 'github') continue
    const matches = targets.filter(target => !target.pull_request && target.title === source.title)
    const originals = [...gitlab.values()].filter(item => item.title === source.title)
    if (matches.length === 1 && originals.length === 1) pair(source, matches[0])
  }
  const link = (value, url, title = null) => serialize({
    type: 'link', url, title, children: [{ type: 'text', value: value.replace(/\s+/g, ' ') }],
  })
  const render = (reference, side, suffix = '', tooltip = null) => {
    const item = (side === 'gitlab' ? gitlab : github).get(reference)
    const host = side === 'gitlab' ? 'GitLab' : 'GitHub'
    const url = item?.web_url ?? item?.html_url ?? (side === 'gitlab'
      ? `https://gitlab.com/${project}/-/${reference[0] === '!' ? 'merge_requests' : 'issues'}/${reference.slice(1)}`
      : `https://github.com/${repository}/issues/${reference.slice(1)}`)
    const other = counterparts.get(url)
    const original = link(item?.title ?? `${host} ${reference}`, url + suffix, tooltip)
    if (!other) return original
    const otherSide = side === 'gitlab' ? 'GitHub' : 'GitLab'
    const otherReference = side === 'gitlab' ? `#${other.number}` : gitlabReferences.get(other.web_url)
    return `${original} (${link(`${otherSide} ${otherReference}`, other.html_url ?? other.web_url)})`
  }
  const urlReference = (url, side, tooltip = null) => {
    if (!URL.canParse(url)) return
    const parsed = new URL(url)
    const base = side === 'gitlab' ? `https://gitlab.com/${project}/-/` : `https://github.com/${repository}/`
    if (!(parsed.origin + parsed.pathname).toLowerCase().startsWith(base.toLowerCase())) return
    const [kind, id, ...extra] = parsed.pathname.slice(new URL(base).pathname.length).split('/')
    const kinds = side === 'gitlab' ? ['issues', 'work_items', 'merge_requests'] : ['issues', 'pull']
    if (extra.length > 1 || extra.some(Boolean) || !kinds.includes(kind.toLowerCase()) || !/^\d+$/.test(id)) return
    return render(`${kind.toLowerCase() === 'merge_requests' ? '!' : '#'}${id}`, side, parsed.search + parsed.hash, tooltip)
  }
  const rewrite = (body, side) => markdown(body, (node, original) => {
    if (node.type === 'link') return urlReference(node.url, side, node.title)
    if (node.type !== 'text') return
    // Tracker syntax and non-HTTP URL fragments are application-specific.
    const tokens = /\\.|(?<![\w/&#])(?:opentubex\/OpenTubeX|OpenTubeX\/OpenTubeX|OpenTubeX)?[#!]\d+\b|(?<![\w/&#@-])GH-\d+\b(?![@-])|(?<!\w)(?:[a-z][a-z\d+.-]*:|\.{0,2}\/|[\w.-]+[/?#])[^\s<>]+|[?#][^\s<>]+/gi
    return original.replace(tokens, token => {
      const gh = side === 'github' && token.match(/^GH-(\d+)$/i)
      if (gh) return render(`#${gh[1]}`, side)
      const reference = token.match(/^(opentubex\/OpenTubeX|OpenTubeX\/OpenTubeX|OpenTubeX)?([#!]\d+)$/i)
      return reference && (side === 'gitlab' || (reference[2][0] === '#' && reference[1]?.toLowerCase() !== 'opentubex'))
        ? render(reference[2], side)
        : token
    })
  })
  return { rewrite, pair }
}

function mediaMirror(client) {
  const mirrored = new Map()
  const failures = []
  let releases
  return {
    failures,
    url: path => mirrored.get(path),
    async add(bodies) {
      const paths = new Set()
      for (const body of bodies) content(body, true, path => { paths.add(path) })
      for (const path of paths) {
        const [, secret, file] = path.match(/^\/uploads\/([\da-f]{32})\/([^/?#]+)$/) ?? []
        if (!secret || mirrored.has(path) || !imageExtensions.includes(file.split('.').at(-1).toLowerCase())) continue
        try {
          // Names derive from GitLab's upload secret, so each file is copied once.
          const name = `${secret}-${file.replace(/[^\w.-]+/g, '-')}`
          releases ??= await Promise.all((await list(client, 'media', `repos/${mediaRepository}/releases`))
            .filter(release => release.tag_name === mediaRelease || release.tag_name.startsWith(`${mediaRelease}-`))
            .map(async release => ({ ...release, assets: await list(client, 'media', `repos/${mediaRepository}/releases/${release.id}/assets`) })))
          let asset = releases.flatMap(release => release.assets)
            // An interrupted upload leaves an empty asset in the starter state.
            .find(asset => asset.name === name && asset.state === 'uploaded')
          if (!asset) {
            const download = await client.download(path)
            // Deleted uploads keep their GitLab link.
            if (download.status === 404) continue
            if (!download.bytes) throw new SyncError(`GitLab upload download: HTTP ${download.status}`)
            if (!download.type?.startsWith('image/')) continue
            let release = releases.find(release => release.assets.length < 1000)
            if (!release) {
              const tag = releases.length ? `${mediaRelease}-${releases.length + 1}` : mediaRelease
              release = {
                ...await client.media(`repos/${mediaRepository}/releases`, 'POST', {
                  tag_name: tag, name: tag, body: 'Images copied from GitLab reports mirrored to OpenTubeX/OpenTubeX.', make_latest: 'false',
                }),
                assets: []
              }
              releases.push(release)
            }
            asset = await client.media(`https://uploads.github.com/repos/${mediaRepository}/releases/${release.id}/assets?name=${name}`, 'POST', download.bytes, download.type)
            release.assets.push(asset)
          }
          mirrored.set(path, asset.browser_download_url)
        } catch (error) {
          failures.push(`GitLab upload ${secret}: ${error instanceof SyncError ? error.message : 'request failed'}`)
        }
      }
    },
  }
}

export function createClient(token, mediaToken, retryDelay = 2000) {
  const gh = (args, input, env) => {
    try {
      return JSON.parse(execFileSync('gh', args, {
        input,
        env: { ...process.env, ...env },
        encoding: 'utf8',
        timeout: 30000,
        maxBuffer: 20 * 1024 * 1024,
        // Avoid emitting response bodies containing user content into Actions logs.
        stdio: ['pipe', 'pipe', 'pipe'],
      }))
    } catch (error) {
      const status = error.stderr?.toString().match(/HTTP (\d{3})/)?.[1]
      const message = `GitHub ${args[3]} ${args[1]} failed${status ? `: HTTP ${status}` : ''}`
      throw status ? new HttpError(message, { status: Number(status) }) : new SyncError(message)
    }
  }
  // POST is not idempotent: a lost response may still have created a comment or asset.
  const ghRetrying = (args, input, env) =>
    retrying(args[3] !== 'POST' && retryDelay, `GitHub ${args[3]} ${args[1]}`, async () => gh(args, input, env))
  return {
    gl(path, method = 'GET', body) {
      // POST is not idempotent: a lost response may still have created a note.
      return retrying(method !== 'POST' && retryDelay, `GitLab ${method} ${path}`, async () => {
        const response = await fetch(`https://gitlab.com/api/v4/${path}`, {
          method,
          headers: { 'Content-Type': 'application/json', 'PRIVATE-TOKEN': token },
          body: body ? JSON.stringify(body) : undefined,
          redirect: 'error',
          signal: AbortSignal.timeout(30000),
        })
        if (!response.ok) throw new HttpError(`GitLab ${method} ${path}: HTTP ${response.status}`, response)
        return response.json()
      })
    },
    async gh(path, method = 'GET', body) {
      // Space mutations to stay below GitHub's secondary content-creation limits.
      if (method !== 'GET') await timers.setTimeout(1100)
      return ghRetrying(['api', path, '--method', method, ...body ? ['--input', '-'] : []], body && JSON.stringify(body))
    },
    // GITHUB_TOKEN cannot write to the media repository.
    async media(path, method = 'GET', body, type) {
      const args = ['api', path, '--method', method]
      const env = { GH_TOKEN: mediaToken }
      if (!Buffer.isBuffer(body)) return ghRetrying([...args, ...body ? ['--input', '-'] : []], body && JSON.stringify(body), env)
      // Asset uploads need a Content-Length, which gh only sends for file input.
      const directory = mkdtempSync(join(tmpdir(), 'gitlab-upload-'))
      try {
        writeFileSync(join(directory, 'asset'), body)
        return await ghRetrying([...args, '--input', join(directory, 'asset'), '-H', `Content-Type: ${type}`], undefined, env)
      } finally {
        rmSync(directory, { recursive: true, force: true })
      }
    },
    download(path) {
      return retrying(retryDelay, 'GitLab upload download', async () => {
        const response = await fetch(uploadsUrl + path.slice('/uploads/'.length), { redirect: 'error', signal: AbortSignal.timeout(30000) })
        if (transient(response.status)) throw new HttpError(`GitLab upload download: HTTP ${response.status}`, response)
        return {
          status: response.status,
          type: response.headers.get('content-type'),
          bytes: response.ok ? Buffer.from(await response.arrayBuffer()) : null,
        }
      })
    },
  }
}

export async function list(client, side, path) {
  const items = []
  for (let page = 1; ; page++) {
    const batch = await client[side](`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`)
    if (!Array.isArray(batch)) throw new Error(`Expected a list from ${side}`)
    items.push(...batch)
    if (batch.length < 100) return items
  }
}

const bySync = (note, bot) => note.author.id === bot.id || note.author.id === formerGitlabAuthor

// GitLab notes written by people, excluding the sync's own copies and backlinks.
const gitlabNote = (note, bot) => !note.system && !note.internal && !note.confidential &&
  !(bySync(note, bot) && (markedId(note.body, 'github') || markedId(note.body, 'link') || markedId(note.body, 'template')))

export async function sync(client) {
  const glBase = `projects/${encodeURIComponent(project)}/issues`
  const ghBase = `repos/${repository}/issues`
  const bot = await client.gl('user')
  const sources = await list(client, 'gl', `${glBase}?scope=all&state=all&order_by=created_at&sort=asc`)
  const allTargets = await list(client, 'gh', `${ghBase}?state=all&sort=created&direction=asc`)
  // Merge-request references use direct links; issue sync needs no MR API access.
  const references = referenceResolver(sources, allTargets)
  const targets = allTargets
    .filter(issue => !issue.pull_request && githubBots.includes(issue.user.login))
  let synced = 0
  const failures = []
  const prepared = []
  const media = mediaMirror(client)
  // Establish every native issue's counterpart before rendering references,
  // including references to reports created later in the same sync run.
  for (const source of sources) {
    // Only native public reports. Imported GitHub issues already have originals.
    if (source.confidential !== false || source.imported || source.imported_from === 'github') continue
    try {
      const glIssue = `${glBase}/${source.iid}`
      const notes = await list(client, 'gl', `${glIssue}/notes?sort=asc&order_by=created_at`)
      // The newest backlink wins, since the bot replaces ones it cannot edit.
      const link = notes.findLast(note => bySync(note, bot) && markedId(note.body, 'link'))
      const linkedNumber = link && Number(markedId(link.body, 'link'))
      let target = linkedNumber
        ? targets.find(issue => issue.number === linkedNumber)
        : targets.find(issue => markedId(issue.body, 'issue') === String(source.iid))
      // Never silently duplicate a linked issue that was deleted or transferred.
      if (linkedNumber && !target) throw new SyncError(`Missing linked GitHub issue for GitLab #${source.iid}`)
      if (!target) {
        // Reports without a template are closed instead of copied. A rejected
        // report syncs once its reporter applies a template and reopens it.
        const rejected = notes.some(note => bySync(note, bot) && markedId(note.body, 'template'))
        if (!usesTemplate(source.description)) {
          if (source.state !== 'opened') continue
          if (!rejected) await client.gl(`${glIssue}/notes`, 'POST', { body: rejectionBody(source) })
          await client.gl(glIssue, 'PUT', { state_event: 'close' })
          continue
        }
        if (rejected && source.state !== 'opened') continue
      }
      await media.add([source.description, ...notes.filter(note => gitlabNote(note, bot)).map(note => note.body)])
      if (!target) {
        target = await client.gh(ghBase, 'POST', {
          title: source.title,
          body: issueBody(source, references.rewrite, media.url),
          labels: reportLabels(source.description),
        })
        targets.push(target)
      }
      references.pair(source, target)
      prepared.push({ source, target, notes, link })
    } catch (error) {
      failures.push(`GitLab #${source.iid}: ${error instanceof SyncError ? error.message : 'request failed'}`)
    }
  }
  for (const { source, target, notes, link } of prepared) {
    try {
      const glIssue = `${glBase}/${source.iid}`
      const body = issueBody(source, references.rewrite, media.url)
      if (target.title !== source.title || target.body !== body) {
        await client.gh(`${ghBase}/${target.number}`, 'PATCH', { title: source.title, body })
        Object.assign(target, { title: source.title, body })
      }
      // Read status again after content updates, so a concurrent triage change wins.
      const current = await client.gh(`${ghBase}/${target.number}`)
      const githubState = current.state === 'closed' ? 'closed' : 'opened'
      let state = githubState
      if (source.state !== githubState) {
        // The backlink records the state seen at the last successful sync, so
        // the side that changed since then determines the new shared state.
        // For older backlinks without a state marker, preserve a closure.
        const previous = linkedState(link?.body)
        state = previous === githubState ? source.state : previous === source.state ? githubState : 'closed'
        if (state !== githubState) {
          await client.gh(`${ghBase}/${target.number}`, 'PATCH', { state: state === 'closed' ? 'closed' : 'open' })
        } else {
          await client.gl(glIssue, 'PUT', { state_event: state === 'closed' ? 'close' : 'reopen' })
        }
      }
      // Only authors can edit notes, so the bot posts a new one in place of the former account's.
      const save = async (note, body) => {
        if (note?.body === body) return
        if (note?.author.id === bot.id) await client.gl(`${glIssue}/notes/${note.id}`, 'PUT', { body })
        else await client.gl(`${glIssue}/notes`, 'POST', { body })
      }
      await save(link, linkBody(target, state))
      const comments = await list(client, 'gh', `${ghBase}/${target.number}/comments`)
      for (const note of notes) {
        if (!gitlabNote(note, bot)) continue
        const existing = comments.find(comment => githubBots.includes(comment.user.login) &&
          markedId(comment.body, 'gitlab') === String(note.id))
        const body = commentBody(note, 'gitlab', source, references.rewrite, media.url)
        if (!existing) {
          await client.gh(`${ghBase}/${target.number}/comments`, 'POST', { body })
        } else if (existing.body !== body) {
          await client.gh(`${ghBase}/comments/${existing.id}`, 'PATCH', { body })
        }
      }
      for (const comment of comments) {
        if (githubBots.includes(comment.user.login) && markedId(comment.body, 'gitlab')) continue
        const existing = notes.findLast(note => bySync(note, bot) && markedId(note.body, 'github') === String(comment.id))
        await save(existing, commentBody(comment, 'github', source, references.rewrite))
      }
      synced++
    } catch (error) {
      failures.push(`GitLab #${source.iid}: ${error instanceof SyncError ? error.message : 'request failed'}`)
    }
  }
  // Reports with uncopied images still sync with GitLab links and are repaired by a later run.
  const errors = [
    failures.length && `Failed to sync ${failures.length} reports:\n${failures.join('\n')}`,
    media.failures.length && `Failed to copy ${media.failures.length} images:\n${media.failures.join('\n')}`,
  ].filter(Boolean)
  if (errors.length) throw new SyncError(errors.join('\n'))
  return synced
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const token = process.env.GITLAB_ISSUE_SYNC_TOKEN
  const mediaToken = process.env.MEDIA_TOKEN
  if (!token || !mediaToken || !process.env.GH_TOKEN) throw new Error('GITLAB_ISSUE_SYNC_TOKEN, MEDIA_TOKEN and GH_TOKEN are required')
  try {
    console.log(`Synchronized ${await sync(createClient(token, mediaToken))} GitLab reports.`)
  } catch (error) {
    // Subprocess errors can contain private response bodies; report no credentials/content.
    if (error instanceof SyncError) console.error(error.message)
    console.error('Issue synchronization failed. Check API access, rate limits, and linked issues. Completed writes will be reconciled on the next run.')
    process.exitCode = 1
  }
}
