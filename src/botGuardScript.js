import { BotGuardClient } from 'bgutils-js/botguard'
import { buildURL, GOOG_API_KEY } from 'bgutils-js/utils'
import { WebPoMinter } from 'bgutils-js/webpo'

// This script has it's own Rspack config, as it gets passed as a string to Electron's evaluateJavaScript function
// in src/main/poTokenGenerator.js

// A request can hang without failing on a connection that the network has
// not brought up yet or has dropped. The hosts end the whole run after 30
// seconds and take that for a stuck BotGuard program, which retrying cannot
// fix, so each request fails well before, as a timeout that waits for the network.
const REQUEST_TIMEOUT_MS = 10_000
// Slow earlier steps must not push a later request past the hosts' deadline
const RUN_REQUEST_BUDGET_MS = 25_000

/**
 * Sends a request and reads its response within {@linkcode REQUEST_TIMEOUT_MS},
 * and before `deadline`.
 * iOS replaces `fetch` with one that ignores the abort signal, so the timeout
 * rejects on its own.
 * @template T
 * @param {number} deadline
 * @param {string} url
 * @param {RequestInit} init
 * @param {(response: Response) => Promise<T>} read
 * @returns {Promise<T>}
 */
async function request(deadline, url, init, read) {
  const controller = new AbortController()
  let timer
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error(`BotGuard request to ${new URL(url).host} timed out`))
    }, Math.max(0, Math.min(REQUEST_TIMEOUT_MS, deadline - Date.now())))
  })
  try {
    return await Promise.race([fetch(url, { ...init, signal: controller.signal }).then(read), timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Based on: https://github.com/LuanRT/BgUtils/blob/main/examples/node/innertube-challenge-fetcher-example.ts
 * @param {string} videoId
 * @param {import('youtubei.js').Session['context']} context
 * @param {object} initialAttestationData
 * @param {object} ytConfig
 */
export default async function (videoId, context, initialAttestationData, ytConfig) {
  const requestDeadline = Date.now() + RUN_REQUEST_BUDGET_MS
  const requestKey = 'O43z0dpjhgX20SCx4KAo'

  let challengeData = initialAttestationData.R

  if (!challengeData.bgChallenge) {
    throw new Error('Failed to get BotGuard challenge')
  }

  let interpreterUrl = challengeData.bgChallenge.interpreterUrl?.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue

  if (!interpreterUrl) {
    challengeData = await request(
      requestDeadline,
      'https://www.youtube.com/youtubei/v1/att/get?prettyPrint=false&alt=json',
      {
        method: 'POST',
        // Android runs this script in its shared WebView cookie store
        credentials: 'omit',
        headers: {
          Accept: '*/*',
          'Content-Type': 'application/json',
          'X-Goog-Visitor-Id': context.client.visitorData,
          'X-Youtube-Client-Version': context.client.clientVersion,
          'X-Youtube-Client-Name': '1'
        },
        body: JSON.stringify({
          engagementType: 'ENGAGEMENT_TYPE_UNBOUND',
          eacrToken: initialAttestationData.T,
          context
        }),
      },
      async challengeResponse => {
        if (!challengeResponse.ok) {
          throw new Error(`Request to ${challengeResponse.url} failed with status ${challengeResponse.status}\n${await challengeResponse.text()}`)
        }
        return await challengeResponse.json()
      }
    )

    if (!challengeData.bgChallenge) {
      throw new Error('Failed to get BotGuard challenge')
    }

    interpreterUrl = challengeData.bgChallenge.interpreterUrl.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue
  }

  if (interpreterUrl.startsWith('//')) {
    interpreterUrl = `https:${interpreterUrl}`
  }

  const interpreterJavascript = await request(requestDeadline, interpreterUrl, {}, response => response.text())

  if (interpreterJavascript) {
    window.yt = { config_: ytConfig } // BotGuard reads the EVENT_ID field
    // eslint-disable-next-line no-new-func
    new Function(interpreterJavascript)()
  } else {
    throw new Error('Could not load VM.')
  }

  const botGuard = await BotGuardClient.create({
    program: challengeData.bgChallenge.program,
    globalName: challengeData.bgChallenge.globalName,
    globalObject: window
  })

  const webPoSignalOutput = []
  const botGuardResponse = await botGuard.snapshot({ webPoSignalOutput }, 10_000)

  const response = await request(requestDeadline, buildURL('GenerateIT', true), {
    method: 'POST',
    credentials: 'omit',
    headers: {
      'content-type': 'application/json+protobuf',
      'x-goog-api-key': GOOG_API_KEY,
      'x-user-agent': 'grpc-web-javascript/0.1',
    },
    body: JSON.stringify([requestKey, botGuardResponse])
  }, integrityTokenResponse => integrityTokenResponse.json())

  if (typeof response[0] !== 'string') {
    throw new Error('Could not get integrity token')
  }

  const integrityTokenBasedMinter = await WebPoMinter.create({ integrityToken: response[0] }, webPoSignalOutput)

  // The desktop app mints later tokens from this attestation until it needs refreshing
  window.ftMintPoToken = id => integrityTokenBasedMinter.mintAsWebsafeString(id)
  window.ftPoTokenValidForSecs = response[1] - (response[2] ?? 0)

  return await integrityTokenBasedMinter.mintAsWebsafeString(videoId)
}
