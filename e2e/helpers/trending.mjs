import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

import { expect } from '@playwright/test'

const fixture = JSON.parse(gunzipSync(readFileSync(new URL(
  '../fixtures/innertube/trending/shows-trending-videos-and-switches-categories/browse-2cd8b157f6ed.0.json.gz',
  import.meta.url
))))

const categories = {
  UCOpNcN46UbXVtpKMrmU4Abg: 'gaming',
  'UCEgdi0XIXXZ-qJOFPf4JSKw': 'sports'
}

export const videoIds = {
  gaming: 'gaming00001',
  sports: 'sports00001'
}

function responseFor(category) {
  const response = structuredClone(fixture)
  const items = response.contents.twoColumnBrowseResultsRenderer.tabs[0]
    .tabRenderer.content.sectionListRenderer.contents[0]
    .itemSectionRenderer.contents[0].shelfRenderer.content.gridRenderer.items
  const renderer = items[0].gridVideoRenderer

  items.splice(1)
  renderer.videoId = videoIds[category]
  renderer.title = { runs: [{ text: `${category} request result` }] }

  return response
}

export async function controlTrendingRequests(page) {
  const requests = []

  await page.route(/\/youtubei\/v1\/browse/, async route => {
    const category = categories[route.request().postDataJSON()?.browseId]
    if (!category) {
      return route.fallback()
    }

    const result = await new Promise(resolve => {
      requests.push({ category, resolve })
    })
    await route.fulfill(result)
  })

  return {
    total() {
      return requests.length
    },
    count(category) {
      return requests.filter(request => request.category === category).length
    },
    fulfill(category) {
      const request = requests.find(request => request.category === category && request.resolve)
      expect(request, `pending ${category} request`).toBeTruthy()
      request.resolve({ json: responseFor(category) })
      request.resolve = null
    },
    reject(category) {
      const request = requests.find(request => request.category === category && request.resolve)
      expect(request, `pending ${category} request`).toBeTruthy()
      request.resolve({ status: 500, json: { error: `${category} request failed` } })
      request.resolve = null
    }
  }
}

export async function trendingCache(page) {
  return await page.evaluate(() => {
    const store = window.$store
    return Object.fromEntries(Object.entries(store.getters.getTrendingCacheForRegion(store.getters.getRegion.toUpperCase())).map(([category, videos]) => [
      category,
      videos?.map(video => video.videoId) ?? null
    ]))
  })
}

export async function trendingTimestamps(page) {
  return await page.evaluate(() => {
    const store = window.$store
    return Object.fromEntries(Object.entries(store.getters.getLastTrendingRefreshTimestamp)
      .map(([category, timestamp]) => [category, timestamp ? new Date(timestamp).getTime() : null]))
  })
}
