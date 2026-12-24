import assert from 'node:assert/strict'
import test from 'node:test'

import { DeviceSignInError } from '../../src/deviceSignIn.js'
import {
  fetchOdyseeFollowedChannelIds,
  OdyseeUnauthorizedError,
  pollOdyseeSignIn,
  refreshOdyseeTokens
} from '../../src/odyseeAccount.js'
import { getOdyseeChannels } from '../../src/platforms/odysee.js'

/** @param {number} index */
const claimId = index => index.toString(16).padStart(40, '0')
const answer = (body, status = 200) => async () => Response.json(body, { status })

test('a sign-in waits for approval, and ends when denied or expired', async () => {
  const poll = fetch => pollOdyseeSignIn(fetch, 'device')
  assert.equal(await poll(answer({ error: 'authorization_pending' }, 400)), 'pending')
  assert.equal(await poll(answer({ error: 'slow_down' }, 400)), 'slow_down')
  // Keeps waiting while Odysee cannot answer
  assert.equal(await poll(async () => { throw new TypeError('Failed to fetch') }), 'pending')
  assert.equal(await poll(answer({}, 503)), 'pending')
  await assert.rejects(poll(answer({ error: 'access_denied' }, 400)), error => error instanceof DeviceSignInError && error.reason === 'denied')
  await assert.rejects(poll(answer({ error: 'expired_token' }, 400)), error => error instanceof DeviceSignInError && error.reason === 'expired')
  await assert.rejects(poll(answer({ error: 'invalid_client' }, 401)), /HTTP 401/)

  const { accessToken, refreshToken, expiresAt } = await poll(answer({ access_token: 'access', refresh_token: 'refresh', expires_in: 18000 }))
  assert.deepEqual([accessToken, refreshToken], ['access', 'refresh'])
  assert.ok(Math.abs(expiresAt - Date.now() - 18_000_000) < 60_000)
})

test('only a refused token ends the sign-in, not a failing server', async () => {
  await assert.rejects(refreshOdyseeTokens(answer({ error: 'invalid_grant' }, 400), 'refresh'), OdyseeUnauthorizedError)
  await assert.rejects(refreshOdyseeTokens(answer({}, 502), 'refresh'), error => !(error instanceof OdyseeUnauthorizedError))
})

test('reads the followed channels from the shared preferences', async () => {
  const read = result => fetchOdyseeFollowedChannelIds(answer({ jsonrpc: '2.0', result }), 'access')
  const following = [
    { notificationsDisabled: true, uri: `lbry://@First#${claimId(1)}` },
    // Written by Odysee's TV app
    { notificationsDisabled: true, uri: `lbry://@Zweiter-Kanäl:${claimId(2)}` },
    { uri: 'lbry://@Short#3' },
    null
  ]
  const subscriptions = [`lbry://@First#${claimId(1)}`, `lbry://@Third#${claimId(3)}`, `lbry://@First#${claimId(1)}/video#${claimId(4)}`]
  assert.deepEqual(await read({ shared: { type: 'object', value: { following, subscriptions } } }), [claimId(1), claimId(2), claimId(3)])
  // Accounts that never saved a preference
  assert.deepEqual(await read({}), [])
  assert.deepEqual(await read({ shared: null }), [])

  // A failed read must not look like an account without follows
  await assert.rejects(read(null), /no result/)
  await assert.rejects(fetchOdyseeFollowedChannelIds(answer({ error: { code: -32603, message: 'wallet not loaded' } }), 'access'),
    error => !(error instanceof OdyseeUnauthorizedError) && /wallet not loaded/.test(error.message))
  // The proxy reports refused tokens as general errors
  await assert.rejects(fetchOdyseeFollowedChannelIds(answer({ error: { code: -32080, message: 'authentication token missing' } }), 'access'), OdyseeUnauthorizedError)
})

test('looks up any number of channels in batches, without the deleted ones', async () => {
  const ids = Array.from({ length: 120 }, (_, index) => claimId(index))
  const deleted = claimId(60)
  const sizes = []
  const channels = await getOdyseeChannels(async (_url, init) => {
    const { params } = JSON.parse(init.body)
    sizes.push(params.claim_ids.length)
    return Response.json({
      result: {
        items: params.claim_ids.filter(id => id !== deleted)
          .map(id => ({ value_type: 'channel', claim_id: id, name: '@Creator', canonical_url: `lbry://@Creator#${id}`, value: {} }))
      }
    })
  }, ids)
  // Odysee returns 50 claims at most
  assert.deepEqual(sizes, [50, 50, 20])
  assert.deepEqual(channels.map(channel => channel.id), ids.filter(id => id !== deleted))
})
