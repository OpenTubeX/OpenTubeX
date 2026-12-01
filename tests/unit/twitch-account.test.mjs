import assert from 'node:assert/strict'
import test from 'node:test'

import {
  fetchTwitchFollowedChannels,
  pollTwitchSignIn,
  setTwitchFollow,
  TwitchSignInError,
  TwitchUnauthorizedError
} from '../../src/twitchAccount.js'

const TOKEN = 'abcdefghijklmnopqrstuvwxyz0123'

test('a sign-in waits for approval, slows down when asked, and ends when denied or expired', async () => {
  const answers = [
    [400, { status: 400, message: 'authorization_pending' }],
    [400, { status: 400, message: 'slow_down' }],
    [200, { access_token: TOKEN, refresh_token: 'refresh', scope: ['chat:read'], token_type: 'bearer' }],
    [400, { status: 400, message: 'access_denied' }],
    [400, { status: 400, message: 'invalid device code' }],
    // Keeps waiting while Twitch cannot answer, but not when it refuses the app
    'offline',
    [503, {}],
    [429, {}],
    [403, { status: 403, message: 'invalid client' }]
  ]
  const fetcher = async (url, options) => {
    assert.equal(url, 'https://id.twitch.tv/oauth2/token')
    assert.equal(new URLSearchParams(options.body).get('device_code'), 'device')
    const answer = answers.shift()
    if (answer === 'offline') throw new TypeError('Failed to fetch')
    const [status, body] = answer
    return Response.json(body, { status })
  }

  assert.equal(await pollTwitchSignIn(fetcher, 'device'), 'pending')
  assert.equal(await pollTwitchSignIn(fetcher, 'device'), 'slow_down')
  assert.deepEqual(await pollTwitchSignIn(fetcher, 'device'), { accessToken: TOKEN })
  await assert.rejects(pollTwitchSignIn(fetcher, 'device'), error => error instanceof TwitchSignInError && error.reason === 'denied')
  await assert.rejects(pollTwitchSignIn(fetcher, 'device'), error => error instanceof TwitchSignInError && error.reason === 'expired')
  assert.equal(await pollTwitchSignIn(fetcher, 'device'), 'pending')
  assert.equal(await pollTwitchSignIn(fetcher, 'device'), 'pending')
  assert.equal(await pollTwitchSignIn(fetcher, 'device'), 'slow_down')
  await assert.rejects(pollTwitchSignIn(fetcher, 'device'), /HTTP 403/)
})

test('reads every page of followed channels, and reports an ended sign-in', async () => {
  const pages = {
    '': { data: [{ broadcaster_id: '1', broadcaster_login: 'first', broadcaster_name: 'First' }], pagination: { cursor: 'next' } },
    next: {
      data: [
        { broadcaster_id: '2', broadcaster_login: 'Second', broadcaster_name: '' },
        // Invalid entries are skipped instead of failing the sync
        { broadcaster_id: 'not-an-id', broadcaster_login: 'third', broadcaster_name: 'Third' }
      ],
      pagination: {}
    }
  }
  const fetcher = async (url, options) => {
    const parsed = new URL(url)
    assert.equal(parsed.pathname, '/helix/channels/followed')
    assert.equal(parsed.searchParams.get('user_id'), '42')
    assert.equal(options.headers.Authorization, `Bearer ${TOKEN}`)
    return Response.json(pages[parsed.searchParams.get('after') ?? ''])
  }

  assert.deepEqual(await fetchTwitchFollowedChannels(fetcher, TOKEN, '42'), [
    { id: '1', login: 'first', name: 'First' },
    { id: '2', login: 'second', name: 'Second' }
  ])
  await assert.rejects(
    fetchTwitchFollowedChannels(async () => new Response('', { status: 401 }), TOKEN, '42'),
    TwitchUnauthorizedError
  )
  // A list that stops early would unfollow the channels it leaves out
  const repeating = async () => Response.json({ data: [{ broadcaster_id: '1', broadcaster_login: 'first', broadcaster_name: 'First' }], pagination: { cursor: 'same' } })
  await assert.rejects(fetchTwitchFollowedChannels(repeating, TOKEN, '42'), /repeated/)
})

test('a follow fails when Twitch refuses it', async () => {
  const bodies = []
  const answer = body => async (_url, options) => {
    bodies.push(JSON.parse(options.body))
    return Response.json(body)
  }

  await setTwitchFollow(answer({ data: { followUser: { error: null, follow: { followedAt: '2026-01-01T00:00:00Z' } } } }), TOKEN, '7', true)
  await setTwitchFollow(answer({ data: { unfollowUser: { follow: { followedAt: '2026-01-01T00:00:00Z' } } } }), TOKEN, '7', false)
  assert.deepEqual(bodies.map(body => body.variables), [{ id: '7' }, { id: '7' }])
  await assert.rejects(setTwitchFollow(answer({ data: { followUser: { error: { code: 'TOO_MANY_FOLLOWS' }, follow: null } } }), TOKEN, '7', true), /TOO_MANY_FOLLOWS/)
  await assert.rejects(setTwitchFollow(answer({ errors: [{ message: 'service error' }], data: { followUser: null } }), TOKEN, '7', true))
  // Synced as followed only once Twitch made the follow
  await assert.rejects(setTwitchFollow(answer({ data: { followUser: { error: null, follow: null } } }), TOKEN, '7', true), /did not confirm/)
})
