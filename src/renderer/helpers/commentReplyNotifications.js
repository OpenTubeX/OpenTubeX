import { LocalNotifications } from '@capacitor/local-notifications'
import { ref } from 'vue'

import store from '../store/index'
import i18n from '../i18n/index'
import { createLocalCommentsClient, getLocalCommunityPostComments } from './api/local'
import { extractNumberFromString } from './feed-metadata'
import { formatNumber } from './utils'
import { parseCompactNumber, parseInRequestLanguage } from './youtube-text'
import {
  deliverAndroidNotification,
  isAndroidBackgroundRenderer,
  onPeriodicBackgroundTask,
  setPeriodicBackgroundTask
} from './androidBackgroundSync.js'
import { clearLegacyAndroidNotificationChecks, readLegacyAndroidWatchedComments } from './androidSubscriptionRefresh'
import { isAppHidden } from './appVisibility'
import { capacitorNotificationHistory } from './capacitorNotificationHistory'
import { getCommentLocalNotificationId } from './capacitorSystemNotifications'
import { openNotificationEntry, showInAppNotification, withThumbnail } from './notificationHistory'
import { requestCapacitorNotificationPermission } from './platformFeed'
import { getSelectedYouTubeProfile, isSignedInToYouTube } from './youtube-account-state'
import {
  checkCommentHearts,
  cleanCommentText,
  COMMENT_TEXT_LIMIT,
  findCommentHeart,
  findCommentsToLink,
  findNewReplies,
  getHeartComments,
  getCommentNotificationTarget,
  getWatchedCommentId,
  isOwnWatchedComment,
  isSameWatchedComment,
  markThreadOpened,
  normalizeTrackedCommentThreads,
  trackComment,
  untrackComment,
  updateWatchedCommentText
} from '../../commentReplyTracking.js'

const STORAGE_KEY = 'commentReplyThreads'
const LOCK_NAME = 'opentubex-comment-reply-check'
const CHECK_INTERVAL_MS = 15 * 60 * 1000
// Reply pages hold 10 replies each.
const MAX_REPLY_PAGES = 10
const CHANNEL_ID = 'comment-replies'
const isAndroid = !!process.env.IS_CAPACITOR && !process.env.IS_IOS

/** @typedef {import('../../commentReplyTracking.js').TrackedCommentThread} TrackedCommentThread */
/** @typedef {import('./api/youtube-account-parsers.js').YouTubeCommentTarget} YouTubeCommentTarget */

/**
 * How watched comments identify what they are on.
 * @param {YouTubeCommentTarget} target
 * @returns {{ videoId: string, postAuthorId?: string }}
 */
function getWatchedCommentPage(target) {
  return 'postId' in target ? { videoId: target.postId, postAuthorId: target.channelId } : { videoId: target.videoId }
}

/**
 * The watched comments as last loaded, for the watch buttons on comments.
 * @type {import('vue').Ref<TrackedCommentThread[]>}
 */
export const watchedComments = ref([])

/** @returns {TrackedCommentThread[]} */
/** @param {number} [now] when the watches must still run */
function loadThreads(now = Date.now()) {
  try {
    return normalizeTrackedCommentThreads(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]'), now)
  } catch {
    return []
  }
}

/** @param {TrackedCommentThread[]} threads */
function saveThreads(threads) {
  if (threads.length > 0) localStorage.setItem(STORAGE_KEY, JSON.stringify(threads))
  else localStorage.removeItem(STORAGE_KEY)
  watchedComments.value = threads
}

/** Whether comments can be watched for replies, which the settings turn on. */
export function isCommentWatchingEnabled() {
  return store.getters.getCommentReplyNotifications && store.getters.getNotificationMode !== 'off'
}

/**
 * Watches the thread of a comment the account just posted for replies.
 * @param {YouTubeCommentTarget} target
 * @param {string} threadId the top-level comment
 * @param {string} commentId the posted comment, the same as `threadId` unless it is a reply
 * @param {import('./api/youtube-account').YouTubeAccount | null} account the channel that posted it
 * @param {string} text the posted text, shown in the list of watched comments
 * @param {string} videoTitle the video's title, or what shows for a post
 */
export function trackCommentReplies(target, threadId, commentId, account, text, videoTitle) {
  // Without its channel, the account's own replies would be announced too.
  if (!isCommentWatchingEnabled() || !store.getters.getYouTubeAccountReplyNotifications || !account?.channelId) return
  const comment = {
    ...getWatchedCommentPage(target),
    threadId,
    commentId,
    channelId: account.channelId,
    handle: getSelectedYouTubeProfile(account)?.handle ?? null,
    accountId: account.channelId,
    text: text.slice(0, COMMENT_TEXT_LIMIT),
    videoTitle,
    // Just posted, so a heart or likes found later are new.
    hearted: false,
    likes: 0
  }
  // The comment is posted, so failing to watch it must not fail the post.
  saveComment(comment).catch(error => console.error('Failed to watch a comment for replies', error))
}

/**
 * Watches a loaded comment for replies, from the replies it has now.
 * @param {YouTubeCommentTarget} target
 * @param {string} videoTitle the video's title, or what shows for a post
 * @param {{ id: string, authorId: string, author: string, text: string }} comment `text` is HTML
 * @returns {Promise<boolean>} false when the comment is gone
 */
export async function watchComment(target, videoTitle, { id, authorId, author, text }) {
  const account = isSignedInToYouTube(store.getters) ? store.getters.getYouTubeAccount : null
  const threadId = id.split('.')[0]
  const watched = {
    ...getWatchedCommentPage(target),
    threadId,
    commentId: id,
    channelId: authorId,
    handle: author || null,
    accountId: account?.channelId ?? '',
    text: (new DOMParser().parseFromString(text, 'text/html').body.textContent ?? '').slice(0, COMMENT_TEXT_LIMIT),
    videoTitle
  }
  // The replies so far count as seen, and a heart and likes it has already count as announced, so only new ones are announced.
  const result = await fetchThread({ ...watched, postedAt: 0, replyCount: -1, seen: [] })
  if (!result) return false
  const heart = result.hearts.get(getWatchedCommentId(watched))
  await saveComment({
    ...watched,
    replyCount: result.replyCount,
    seen: result.replies.map(reply => reply.id),
    hearted: heart?.hearted,
    likes: heart?.likes ?? undefined
  })
  return true
}

/** @param {Parameters<typeof trackComment>[1]} comment */
async function saveComment(comment) {
  // Watching is on unless turned off, so the first watched comment asks for the permission.
  if (process.env.IS_CAPACITOR) requestCapacitorNotificationPermission()
  saveThreads(trackComment(loadThreads(), comment))
}

/**
 * Stops watching a comment, with its author's other comments in the thread.
 * @param {Pick<TrackedCommentThread, 'videoId' | 'threadId' | 'channelId'>} comment
 */
export async function unwatchComment({ videoId, threadId, channelId }) {
  saveThreads(untrackComment(loadThreads(), { videoId, threadId, channelId }))
}

/**
 * Shows the new text of an edited comment in the list of watched comments.
 * @param {YouTubeCommentTarget} target
 * @param {string} commentId the full ID, `threadId.replyId` for a reply
 * @param {string} text
 */
export function updateEditedWatchedComment(target, commentId, text) {
  // The comment is edited, so failing to update the list must not fail the edit.
  try {
    const threads = updateWatchedCommentText(loadThreads(), getWatchedCommentPage(target).videoId, commentId, text)
    if (threads) saveThreads(threads)
  } catch (error) {
    console.error('Failed to update an edited watched comment', error)
  }
}

/**
 * Counts opening a thread, as from a notification or the list of watched
 * comments, as activity of the comments watched in it.
 * @param {string} videoId
 * @param {string} commentId a comment in the thread, `threadId.replyId` for a reply
 */
export async function markWatchedThreadOpened(videoId, commentId) {
  const threads = markThreadOpened(loadThreads(), videoId, commentId.split('.')[0])
  if (threads) saveThreads(threads)
}

/**
 * The watched comment that covers a loaded comment, if any.
 * @param {YouTubeCommentTarget} target
 * @param {{ id: string, authorId: string }} comment
 */
export function findWatchedComment(target, { id, authorId }) {
  const key = { videoId: getWatchedCommentPage(target).videoId, threadId: id.split('.')[0], channelId: authorId }
  // Watching only the author's replies does not cover their top-level comment's whole thread.
  return watchedComments.value.find(thread => isSameWatchedComment(thread, key) &&
    (id !== key.threadId || thread.commentId === key.threadId)) ?? null
}

/** @returns {Promise<TrackedCommentThread[]>} the watched comments, last active first */
export async function getWatchedComments() {
  await migrateAndroidWatchedComments()
  const threads = loadThreads()
  watchedComments.value = threads
  return threads
}

let androidMigration = null
// Kept until the cleanup succeeds, so a retry, also after a restart, does not
// watch again what was unwatched meanwhile.
const ANDROID_IMPORTED_STORAGE_KEY = 'commentReplyThreadsImported'

/**
 * Takes over the comments that the native checks of earlier Android versions
 * watched, keeping the entries watched here meanwhile.
 * @returns {Promise<void>}
 */
function migrateAndroidWatchedComments() {
  // The renderer of the periodic job lacks the plugin, and the app migrates once it opens.
  if (!isAndroid || isAndroidBackgroundRenderer) return Promise.resolve()
  androidMigration ??= (async () => {
    if (localStorage.getItem(ANDROID_IMPORTED_STORAGE_KEY) === null) {
      const legacy = await readLegacyAndroidWatchedComments()
      if (legacy.length > 0) {
        const threads = loadThreads()
        saveThreads(normalizeTrackedCommentThreads([
          ...threads,
          ...legacy.filter(thread => !threads.some(item => isSameWatchedComment(item, thread)))
        ]))
      }
      localStorage.setItem(ANDROID_IMPORTED_STORAGE_KEY, '1')
    }
    // Saved first, so stopping in between takes them over again instead of losing them.
    await clearLegacyAndroidNotificationChecks()
    localStorage.removeItem(ANDROID_IMPORTED_STORAGE_KEY)
  })().catch(error => {
    androidMigration = null
    console.error('Failed to take over the watched comments', error)
  })
  return androidMigration
}

/**
 * The title of a notification about a reply.
 * @param {TrackedCommentThread} thread
 * @param {string} author
 */
function getReplyTitle(thread, author) {
  return isOwnWatchedComment(thread)
    ? i18n.global.t('YouTube Account.{author} replied to your comment', { author })
    : i18n.global.t('YouTube Account.{author} replied to {commentAuthor}', { author, commentAuthor: thread.handle || '?' })
}

/** The channel signed in now, whose replies are never announced. */
function getSignedInChannelId() {
  return isSignedInToYouTube(store.getters) ? store.getters.getYouTubeAccount?.channelId ?? '' : ''
}

/**
 * The thread's reply count and replies, each followed by those nested under it,
 * and whether the watched comments are hearted, and their likes. Loads at most MAX_REPLY_PAGES
 * pages, and none when the count did not change. YouTube nests answers to
 * replies under them, or lists them flat after them.
 * @param {import('../../commentReplyTracking.js').TrackedCommentThread} thread
 * @returns {Promise<{
 *   replyCount: number,
 *   replies: import('../../commentReplyTracking.js').CommentReply[],
 *   hearts: Map<string, import('../../commentReplyTracking.js').CommentHeart>
 * } | null>} null when the thread is gone; `hearts` lacks the comments it did not find
 */
async function fetchThread(thread) {
  const ids = getHeartComments(thread).map(comment => comment.id)
  /** @type {Map<string, import('../../commentReplyTracking.js').CommentHeartResponse>} */
  const found = new Map()
  // A linked reply comes with its thread, and reply pages with their replies,
  // though youtubei.js leaves out their hearts, so they are read from the responses.
  const innertube = await createLocalCommentsClient(data => {
    for (const id of ids) {
      const heart = found.has(id) ? null : findCommentHeart(data, id)
      if (heart) found.set(id, heart)
    }
  })
  // Counts above 1,000 are abbreviated, such as "1.2K", and a comment without likes shows " ".
  /** @param {string | null} text */
  const parseLikes = text => {
    if (text === null) return null
    const likes = text.trim() === '' ? 0 : parseInRequestLanguage(innertube, () => parseCompactNumber(text)) ?? extractNumberFromString(text)
    return Number.isFinite(likes) ? likes : null
  }
  /** @returns {Map<string, import('../../commentReplyTracking.js').CommentHeart>} */
  const getHearts = () => new Map([...found].map(([id, { likeCount, ...heart }]) => [id, { ...heart, likes: parseLikes(likeCount) }]))
  // Sorted by top comments, YouTube leaves out some replies, as a linked reply
  // with the replies nested under it, so it would never answer them.
  /** @param {string} commentId */
  const getLinkedComments = commentId => thread.postAuthorId
    ? getLocalCommunityPostComments(thread.videoId, thread.postAuthorId, 'NEWEST_FIRST', commentId, innertube)
    : innertube.getComments(thread.videoId, 'NEWEST_FIRST', commentId)
  // The thread of the linked comment comes first.
  const comments = await getLinkedComments(getWatchedCommentId(thread))
  const commentThread = comments.contents.find(item => item.comment?.comment_id === thread.threadId)
  if (!commentThread) return null
  // Counts can be abbreviated, such as "1.2K"
  const replyCountText = String(commentThread.comment.reply_count ?? '0')
  const replyCount = parseInRequestLanguage(innertube, () => parseCompactNumber(replyCountText)) ?? (extractNumberFromString(replyCountText) || 0)
  const replies = replyCount === thread.replyCount || !commentThread.has_replies ? [] : await fetchReplies(commentThread, thread)
  // Own comments not found so far each need a request that links them.
  for (const { id } of findCommentsToLink(thread, found)) {
    await getLinkedComments(id)
      .catch(error => console.warn('Could not check a comment for a heart', error))
  }
  return { replyCount, replies, hearts: getHearts() }
}

/**
 * Loads the replies of a thread, each followed by those nested under it, at
 * most MAX_REPLY_PAGES pages. The thread's own pages load first, then nested
 * pages, level by level. Nested replies that YouTube does not include load
 * only where they can be announced: under the watched comments, or anywhere
 * when the whole thread is watched.
 * @param {any} commentThread
 * @param {TrackedCommentThread} thread
 * @returns {Promise<import('../../commentReplyTracking.js').CommentReply[]>}
 */
async function fetchReplies(commentThread, thread) {
  /** @type {import('../../commentReplyTracking.js').CommentReply[]} */
  const replies = []
  // When the linked reply is the only one YouTube shows in its thread, it
  // leaves out the button that loads the replies, so there are none to load.
  if (!commentThread.is_prepopulated && !commentThread.comment_replies_data?.sub_threads.some(item => item.type === 'ContinuationItem')) {
    return replies
  }
  const wholeThread = thread.commentId === thread.threadId
  const watchedIds = new Set(getHeartComments(thread).map(comment => comment.id))
  let loaded = 0
  /** @type {Map<any, any[]>} the replies loaded under each thread or reply */
  const children = new Map()
  /**
   * @param {any} parent a thread, or a reply with replies nested under it
   * @param {boolean} [included] whether to keep only the replies YouTube included
   */
  const loadPages = async (parent, included = false) => {
    const items = []
    children.set(parent, items)
    if (included) {
      items.push(...(parent.replies ?? []).filter(reply => reply.comment?.comment_id))
      return items
    }
    if (!parent.replies) {
      if (loaded >= MAX_REPLY_PAGES) return items
      loaded++
      await parent.getReplies()
    }
    /** @type {any} */
    let page = parent
    while (true) {
      items.push(...(page.replies ?? []).filter(reply => reply.comment?.comment_id))
      if (!page.has_continuation || loaded >= MAX_REPLY_PAGES) return items
      loaded++
      page = await page.getContinuation()
    }
  }
  /** @type {{ parent: any, included?: boolean }[]} */
  let level = [{ parent: commentThread }]
  while (level.length > 0) {
    const next = []
    for (const { parent, included } of level) {
      for (const reply of await loadPages(parent, included)) {
        if (!reply.has_replies) continue
        if (wholeThread || watchedIds.has(reply.comment.comment_id)) next.push({ parent: reply })
        else if (reply.replies) next.push({ parent: reply, included: true })
      }
    }
    level = next
  }
  /**
   * @param {any} parent
   * @param {string} [parentId] the reply's full ID
   */
  const collect = (parent, parentId) => {
    for (const reply of children.get(parent) ?? []) {
      const { comment } = reply
      replies.push({
        id: comment.comment_id,
        authorId: comment.author?.id ?? '',
        author: comment.author?.name ?? '',
        text: cleanCommentText(comment.content?.toString() ?? ''),
        ...(parentId ? { parentId } : {})
      })
      collect(reply, comment.comment_id)
    }
  }
  collect(commentThread)
  return replies
}

/**
 * Shows a notification about a reply, a heart, or a like milestone, and adds it to the history.
 * @param {'comment-reply' | 'comment-heart' | 'comment-like'} kind
 * @param {TrackedCommentThread} thread
 * @param {string} commentId the reply's, or the hearted or liked comment's
 * @param {string} title
 * @param {string} body
 * @param {string} [likes] the milestone of a like notification
 */
async function announce(kind, thread, commentId, title, body, likes = undefined) {
  const { videoId } = thread
  const target = getCommentNotificationTarget(kind, videoId, commentId, likes)
  if (!target) return
  // Posts have no thumbnail of their own.
  const thumbnail = thread.postAuthorId ? undefined : withThumbnail(videoId).thumbnail

  if (isAndroid) {
    const mode = store.getters.getNotificationMode
    if (!isCommentWatchingEnabled() || mode === 'off') return
    // Android shows it like an upload, or leaves it to the visible app, which
    // adds it to the history.
    await deliverAndroidNotification({
      feedType: kind,
      id: likes === undefined ? `${videoId}/${commentId}` : `${videoId}/${commentId}/${likes}`,
      title,
      body,
      thumbnail,
      history: mode === 'both'
    })
    return
  }

  if (process.env.IS_ELECTRON) {
    await window.ftElectron.notificationHistory.notifyComment({ kind, videoId, commentId, likes, title, body, thumbnail })
    return
  }

  // Checked first, as the system suspends hidden apps, also during the check,
  // so the app may be visible again once it returns
  const granted = (await LocalNotifications.checkPermissions()).display === 'granted'
  // Notifications may have been turned off meanwhile.
  if (!isCommentWatchingEnabled()) return
  if (store.getters.getNotificationMode === 'both') {
    const [entry] = capacitorNotificationHistory.add([{ title, body, ...(thumbnail ? { thumbnail } : {}), ...target }])
    // Read on another device already
    if (!entry || entry.read) return
    if (!isAppHidden()) {
      showInAppNotification(entry)
      return
    }
  }
  if (!granted || store.getters.getNotificationMode === 'off') return
  await LocalNotifications.schedule({
    notifications: [{
      id: getCommentLocalNotificationId(kind, commentId, likes),
      title,
      body,
      channelId: CHANNEL_ID,
      // Shown right away, so it needs no exact alarm, which the system would ask the user to allow
      isExactNotification: false,
      // Named before hearts were announced, and kept for notifications shown before
      extra: { commentReplyTarget: target }
    }]
  })
}

async function checkThreads() {
  // Comments of several authors in a thread can be watched, and a reply can answer more than one.
  const announced = new Set()
  const signedInId = getSignedInChannelId()
  // Watches expire from when the check started, so a reply found after one
  // ran out during the check still keeps it watched.
  const startedAt = Date.now()
  for (const key of loadThreads(startedAt)) {
    if (!isCommentWatchingEnabled()) return
    // Reloaded for each thread, as comments watched meanwhile change the list.
    const thread = loadThreads(startedAt).find(item => isSameWatchedComment(item, key))
    if (!thread) continue
    let result
    try {
      result = await fetchThread(thread)
    } catch (error) {
      console.warn('Could not check a comment for replies', error)
      continue
    }
    // Stopped watching while it loaded
    const current = loadThreads(startedAt).find(item => isSameWatchedComment(item, key))
    if (!current) continue
    const { added, seen, active } = result ? findNewReplies(current, result.replies, signedInId) : { added: [], seen: current.seen, active: false }
    const hearts = checkCommentHearts(current, result?.hearts ?? new Map())
    // Announced before they count as seen, so closing the app in between
    // repeats a reply or heart rather than losing it. Those whose announcement
    // fails count as seen too, as retrying could add them to the history twice,
    // and so do the ones left when notifications turn off.
    let disabled = false
    for (const reply of added) {
      disabled = !isCommentWatchingEnabled()
      if (disabled) break
      if (announced.has(`${thread.videoId}/${reply.id}`)) continue
      announced.add(`${thread.videoId}/${reply.id}`)
      await announce('comment-reply', thread, reply.id, getReplyTitle(thread, reply.author || '?'), reply.text)
        .catch(error => console.error('Failed to announce a comment reply', error))
    }
    for (const { id, heart } of hearts.announce) {
      disabled ||= !isCommentWatchingEnabled()
      if (disabled) break
      const title = i18n.global.t('YouTube Account.{author} hearted your comment', { author: heart.author || '?' })
      await announce('comment-heart', current, id, title, heart.text)
        .catch(error => console.error('Failed to announce a comment heart', error))
    }
    for (const { id, likes, text } of hearts.likes) {
      disabled ||= !isCommentWatchingEnabled()
      if (disabled) break
      const title = i18n.global.t('YouTube Account.Your comment got {count} likes', { count: formatNumber(likes) }, likes)
      await announce('comment-like', current, id, title, text, String(likes))
        .catch(error => console.error('Failed to announce comment likes', error))
    }
    const threads = loadThreads(startedAt)
    const index = threads.findIndex(item => isSameWatchedComment(item, key))
    if (index !== -1) {
      if (result) {
        threads[index] = {
          ...threads[index],
          replyCount: result.replyCount,
          seen,
          // Applied to the entry as it is now, which may watch more comments meanwhile.
          comments: checkCommentHearts(threads[index], result.hearts).comments,
          // Follows edits made elsewhere, as on YouTube, but not over one saved here while it loaded.
          text: (threads[index].text === thread.text && result.hearts.get(getWatchedCommentId(threads[index]))?.text.slice(0, COMMENT_TEXT_LIMIT)) ||
            threads[index].text,
          ...(active || hearts.active ? { activeAt: Date.now() } : {})
        }
      } else {
        threads.splice(index, 1)
      }
      saveThreads(threads)
    }
    if (disabled) return
  }
}

/**
 * Whether Android checks while the app is hidden or closed, which it does when
 * it may refresh subscriptions then.
 */
function checksWhileClosed() {
  return isAndroid && isCommentWatchingEnabled() && store.getters.getEnableClosedAppSubscriptionRefresh
}

let activeCheck = null

/** Checks the watched comments, or waits for the check that already runs here. */
function checkOnce() {
  // Windows of the desktop app share the watched comments, so one checks them.
  activeCheck ??= navigator.locks.request(LOCK_NAME, { ifAvailable: true }, async lock => {
    if (lock) await checkThreads()
  }).finally(() => { activeCheck = null })
  return activeCheck
}

/**
 * Checks the watched comments once in the renderer that the periodic job loads
 * while the Android app is closed.
 */
export async function checkCommentRepliesInBackground() {
  if (!checksWhileClosed()) {
    setPeriodicBackgroundTask('commentReplies', false)
    return
  }
  await migrateAndroidWatchedComments()
  await checkOnce()
}

/**
 * Checks the watched comments for replies, and the account's for hearts and likes, while the app runs. On
 * iOS, the checks pause while the app is hidden; Android's periodic job checks
 * then, also after the app was closed, if it may refresh subscriptions then.
 * @returns {() => void} stops the checks
 */
export function startCommentReplyNotifications() {
  let stopped = false
  let timer = null
  let lastCheck = 0
  // Also cancels the native checks of earlier versions, whether or not comments are watched.
  // Each check retries it after a failure.
  migrateAndroidWatchedComments()

  const check = async () => {
    clearTimeout(timer)
    timer = null
    if (stopped) return
    if (isCommentWatchingEnabled() && !(process.env.IS_CAPACITOR && isAppHidden())) {
      lastCheck = Date.now()
      await migrateAndroidWatchedComments()
      await checkOnce().catch(error => console.error('Failed to check comments for replies', error))
    }
    if (!stopped) timer = setTimeout(check, CHECK_INTERVAL_MS)
  }
  check()

  // Windows of the desktop app share the watched comments, so their bells follow each other.
  const reloadWatchedComments = (/** @type {StorageEvent} */ event) => {
    if (event.key === STORAGE_KEY) watchedComments.value = loadThreads()
  }
  window.addEventListener('storage', reloadWatchedComments)

  const checkWhenVisible = () => {
    if (!isAppHidden() && timer !== null && Date.now() - lastCheck >= CHECK_INTERVAL_MS) check()
  }

  let removeTapListener = null
  let stopBackgroundChecks = null
  if (isAndroid) {
    document.addEventListener('visibilitychange', checkWhenVisible)
    stopBackgroundChecks = store.watch(checksWhileClosed, enabled => setPeriodicBackgroundTask('commentReplies', enabled), { immediate: true })
    // While the app is hidden, but not yet closed
    onPeriodicBackgroundTask(async () => {
      if (stopped || !checksWhileClosed()) return
      await migrateAndroidWatchedComments()
      await checkOnce()
    })
  } else if (process.env.IS_CAPACITOR) {
    document.addEventListener('visibilitychange', checkWhenVisible)
    LocalNotifications.addListener('localNotificationActionPerformed', ({ actionId, notification }) => {
      const target = notification?.extra?.commentReplyTarget
      const checked = getCommentNotificationTarget(target?.kind, target?.path?.split('/')[2], target?.query?.commentId, target?.query?.likes)
      if (!checked) return
      capacitorNotificationHistory.markTargetsRead([checked])
      if (actionId !== 'dismiss') openNotificationEntry({ ...checked, read: true })
    }).then(handle => {
      if (stopped) handle.remove()
      else removeTapListener = () => handle.remove()
    })
  }

  return () => {
    stopped = true
    clearTimeout(timer)
    window.removeEventListener('storage', reloadWatchedComments)
    removeTapListener?.()
    stopBackgroundChecks?.()
    document.removeEventListener('visibilitychange', checkWhenVisible)
  }
}
