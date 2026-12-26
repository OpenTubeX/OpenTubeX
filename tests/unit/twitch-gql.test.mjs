import assert from 'node:assert/strict'
import test from 'node:test'

import { fetchTwitchChatReplayPage, twitchGql, TwitchUnauthorizedError } from '../../src/twitchGql.js'

const TOKEN = 'abcdefghijklmnopqrstuvwxyz0123'

test('asks again signed out when Twitch refuses the token, where the caller allows it', async () => {
  const authorizations = []
  const fetcher = async (url, options) => {
    authorizations.push(options.headers.Authorization ?? null)
    return options.headers.Authorization ? new Response('', { status: 401 }) : Response.json({ data: { user: null } })
  }
  assert.deepEqual(await twitchGql({ fetcher, query: '{ user }', token: TOKEN, retryAnonymousOn401: true }), { data: { user: null } })
  assert.deepEqual(authorizations, [`OAuth ${TOKEN}`, null])
  await assert.rejects(twitchGql({ fetcher, query: '{ user }', token: TOKEN }), TwitchUnauthorizedError)

  // Also when the refused response's body already failed
  const failedBody = () => new Response(new ReadableStream({ start(controller) { controller.error(new Error('Connection reset')) } }), { status: 401 })
  await assert.rejects(twitchGql({ fetcher: async () => failedBody(), query: '{ user }', token: TOKEN }), TwitchUnauthorizedError)
})

test('gives up when the caller does, and after its own time limit', async () => {
  const fetcher = (url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
  })
  const controller = new AbortController()
  const request = twitchGql({ fetcher, query: '{ user }', signal: controller.signal })
  controller.abort()
  await assert.rejects(request, { name: 'AbortError' })
  await assert.rejects(twitchGql({ fetcher, query: '{ user }', timeoutMs: 1 }), { name: 'TimeoutError' })
})

test('loads chat replay pages with Twitch\'s registered query, up to a size', async () => {
  let body
  const page = await fetchTwitchChatReplayPage(async (url, options) => {
    body = JSON.parse(options.body)
    return Response.json([{ data: { video: null } }])
  }, '12345', 'cursor')
  assert.deepEqual(page, { data: { video: null } })
  assert.equal(body[0].operationName, 'VideoCommentsByOffsetOrCursor')
  assert.deepEqual(body[0].variables, { videoID: '12345', cursor: 'cursor' })

  // Also when the response doesn't declare its length
  const oversized = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(600_000))
      controller.enqueue(new Uint8Array(600_000))
      controller.close()
    }
  }))
  await assert.rejects(fetchTwitchChatReplayPage(async () => oversized, '12345', 0), /too large/)
})
