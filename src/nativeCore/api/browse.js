// @ts-check
// Home, Trending, Popular, hashtags and single posts.
import { createHashtagPage } from '../pages/hashtagPage.js'
import { createHomePage } from '../pages/homePage.js'
import { createPostPage } from '../pages/postPage.js'
import { definePage } from '../pages/registry.js'
import { createPopularPage, createTrendingPage } from '../pages/trendingPages.js'

const home = definePage({ name: 'home', identity: input => [input.incognito === true], create: createHomePage })
const trending = definePage({ name: 'trending', identity: input => [input.incognito === true], create: createTrendingPage })
const popular = definePage({ name: 'popular', identity: input => [input.incognito === true], create: createPopularPage })
const hashtag = definePage({ name: 'hashtag', identity: input => [input.hashtag, input.incognito === true], create: createHashtagPage })
const post = definePage({ name: 'post', identity: input => [input.postId, input.incognito === true], create: createPostPage })

/** @typedef {{ page: string }} PageInput */

export const browseSlices = {
  /** Input: `{ page, tab?, incognito? }`, where the tab is the one of the address. */
  'home.page': home.slice,
  /** Input: `{ page, incognito? }` */
  'trending.page': trending.slice,
  'popular.page': popular.slice,
  /** Input: `{ page, hashtag, incognito? }` */
  'hashtag.page': hashtag.slice,
  /** Input: `{ page, postId, authorId?, commentId?, incognito? }` */
  'post.page': post.slice,
}

export const browseApi = {
  /** Shows, hides or widens a section. @param {PageInput & { id: string, visible?: boolean, full?: boolean }} input */
  'home.setSection': input => home.get(input).setSection(input.id, input),
  /** @param {PageInput & { id: string, order: string[] }} input `order` holds the sections as shown after the move */
  'home.moveSection': input => home.get(input).moveSection(input.id, input.order),
  /** Opens an entry of a row, and does what goes with it, such as removing it from the queue. @param {PageInput & { section: string, key: string }} input */
  'home.open': input => home.get(input).open(input.section, input.key),
  /** @param {PageInput} input */
  'home.refreshRecommendations': input => { home.get(input).recommendations.refresh() },
  /** @param {PageInput} input */
  'home.resetRecommendations': input => home.get(input).recommendations.reset(),
  /** @param {PageInput & { option: 'exploration' | 'hideSaved' | 'hideMusic' | 'hideSubscribed' | 'enabled', value: any }} input */
  'home.setRecommendations': input => home.get(input).recommendations.set(input.option, input.value),
  /** @param {PageInput & { key: string, type: 'positive' | 'dismiss' | 'blockChannel' }} input */
  'home.feedback': input => home.get(input).recommendations.giveFeedback(input.key, input.type),
  /** Cards of which 60 % stayed in view for a second. @param {PageInput & { keys: string[] }} input */
  'home.recommendationsSeen': input => home.get(input).recommendations.seen(input.keys),
  /** @param {PageInput} input */
  'home.refreshYouTube': input => { home.get(input).youTube.refresh() },
  /** @param {PageInput & { option: 'hideMusic' | 'hideSubscribed', value: boolean }} input */
  'home.setYouTube': input => home.get(input).youTube.set(input.option, input.value),

  /** @param {PageInput & { tab: 'gaming' | 'music' | 'sports' | 'podcasts' }} input */
  'trending.selectTab': input => trending.get(input).selectTab(input.tab),
  /** @param {PageInput} input */
  'trending.refresh': input => trending.get(input).refresh(),
  /** @param {PageInput} input */
  'popular.refresh': input => popular.get(input).refresh(),

  /** @param {PageInput & { tab: 'videos' | 'shorts' }} input */
  'hashtag.selectTab': input => hashtag.get(input).selectTab(input.tab),
  /** @param {PageInput} input */
  'hashtag.retry': input => { hashtag.get(input).retry() },
  /** @param {PageInput} input */
  'post.retry': input => { post.get(input).retry() },
}
