import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

import { createDesktopDatastore } from '../../src/datastores/sqliteNode.js'
import { createSerialQueue } from '../../src/serialQueue.js'
import * as sharedPins from '../../src/commentPins.js'
import * as pinEvents from '../../src/renderer/helpers/sync-comment-pins.js'
import { isValidSeparateProfileId } from '../../src/datastores/profileDatastoreNames.js'

const baseSource = await readFile(new URL('../../src/datastores/handlers/base.js', import.meta.url), 'utf8')
const helperSource = (await readFile(new URL('../../src/renderer/helpers/commentPins.js', import.meta.url), 'utf8'))
  .replace(/^import[\s\S]*? from ['"][^'"]+['"]\n/gm, '')
  .replace(/^export \{[^}]*\}\n/gm, '')
  .replace(/^export (?=(async )?(function|const|let))/gm, '')

function createMemoryStorage (initialValue = null) {
  let value = initialValue

  return {
    getItem: () => value,
    setItem: (_key, nextValue) => { value = nextValue },
    removeItem: () => { value = null }
  }
}

/**
 * The pin helpers of one device, saving to the datastore of each data scope,
 * see `CommentPins` in the base handlers.
 */
async function createDevice (t) {
  const scopes = new Map()
  let scope = null
  const handlersOf = current => {
    if (!scopes.has(current)) {
      const datastore = createDesktopDatastore(':memory:')
      t.after(() => datastore.driver.close())
      scopes.set(current, vm.runInNewContext(
        baseSource.slice(baseSource.indexOf('class CommentPins {'), baseSource.indexOf('\nclass SubscriptionCache {')) + '\nCommentPins',
        { db: { commentPins: datastore }, createSerialQueue, ...sharedPins }
      ))
    }
    return scopes.get(current)
  }
  // Requests capture the scope they are made in, like the app's handlers.
  const DBCommentPinsHandlers = new Proxy({}, { get: (_, method) => (...args) => handlersOf(scope)[method](...args) })
  const exports = vm.compileFunction(`${helperSource}
    return { createCommentPinSnapshot, getCommentPinStorageKey, getCommentReplyPinMarker, loadCommentPins, saveCommentPins, mergePinnedCommentSnapshots, migrateLegacyCommentPins, onCommentPinsChanged, hasPinnedCommentReply, removeProfileCommentPins }`, [
    'DBCommentPinsHandlers', 'getDataScope', 'withDataScope', 'isValidSeparateProfileId', 'emitCommentPinsChanged', 'emitCommentPinsSaved', 'onChanged', 'localStorage', 'process',
    ...Object.keys(sharedPins),
  ])(
    DBCommentPinsHandlers,
    () => scope,
    (next, operation) => {
      const previous = scope
      scope = next ?? null
      try {
        return operation()
      } finally {
        scope = previous
      }
    },
    isValidSeparateProfileId,
    pinEvents.emitCommentPinsChanged,
    pinEvents.emitCommentPinsSaved,
    pinEvents.onCommentPinsChanged,
    createMemoryStorage(),
    { env: {} },
    ...Object.values(sharedPins),
  )
  return { ...exports, handlers: DBCommentPinsHandlers, handlersOf }
}

test('keeps personal comment pins separate by profile and video', async (t) => {
  const { getCommentPinStorageKey, loadCommentPins, saveCommentPins } = await createDevice(t)
  const firstVideo = getCommentPinStorageKey('profile-a', 'video-a')
  const secondVideo = getCommentPinStorageKey('profile-a', 'video-b')
  const secondProfile = getCommentPinStorageKey('profile-b', 'video-a')

  await saveCommentPins(firstVideo, {
    commentIds: new Set(['comment-a', 'comment-b']),
    commentSnapshots: []
  })

  assert.deepEqual(await loadCommentPins(firstVideo), {
    commentIds: new Set(['comment-a', 'comment-b']),
    commentSnapshots: []
  })
  assert.deepEqual(await loadCommentPins(secondVideo), {
    commentIds: new Set(),
    commentSnapshots: []
  })
  assert.deepEqual(await loadCommentPins(secondProfile), {
    commentIds: new Set(),
    commentSnapshots: []
  })
})

test('restores a pinned comment that is missing from the current response', async (t) => {
  const { createCommentPinSnapshot, getCommentPinStorageKey, loadCommentPins, mergePinnedCommentSnapshots, saveCommentPins } = await createDevice(t)
  const contentKey = getCommentPinStorageKey('profile-a', 'video-a')
  const pinnedComment = {
    id: 'pinned-comment',
    author: 'Pinned author',
    authorId: 'UCpinned',
    authorLink: 'UCpinned',
    authorThumb: 'https://example.com/pinned.jpg',
    authorVerified: true,
    authorVerifiedArtist: false,
    dataType: 'local',
    hasOwnerReplied: false,
    hasReplyToken: true,
    creatorThumbnail: 'https://example.com/creator.jpg',
    isEdited: false,
    isHearted: true,
    isMember: false,
    isOwner: false,
    isPinned: false,
    likes: 4,
    memberIconUrl: '',
    numReplies: 0,
    published: 123,
    replies: [],
    showReplies: false,
    text: 'Pinned text',
    time: '1 day ago',
    translationText: 'Pinned text'
  }

  await saveCommentPins(contentKey, {
    commentIds: new Set([pinnedComment.id]),
    commentSnapshots: [createCommentPinSnapshot(pinnedComment)]
  })

  const restored = await loadCommentPins(contentKey)
  const currentComment = { ...pinnedComment, id: 'current-comment', text: 'Current text' }
  assert.deepEqual(restored.commentIds, new Set([pinnedComment.id]))
  assert.equal(restored.commentSnapshots[0].hasReplyToken, false)
  assert.equal(restored.commentSnapshots[0].authorVerified, true)
  assert.equal(restored.commentSnapshots[0].authorVerifiedArtist, false)
  assert.equal(restored.commentSnapshots[0].creatorThumbnail, 'https://example.com/creator.jpg')
  assert.deepEqual(
    mergePinnedCommentSnapshots([currentComment], restored.commentSnapshots),
    [
      { comment: restored.commentSnapshots[0], index: null, persisted: true },
      { comment: currentComment, index: 0, persisted: false }
    ]
  )

  const livePinnedComment = { ...pinnedComment, text: 'Fresh pinned text' }
  assert.deepEqual(
    mergePinnedCommentSnapshots([currentComment, livePinnedComment], restored.commentSnapshots),
    [
      { comment: currentComment, index: 0, persisted: false },
      { comment: livePinnedComment, index: 1, persisted: false }
    ]
  )
})

test('tracks pinned replies separately from their root comment', async (t) => {
  const { getCommentReplyPinMarker, hasPinnedCommentReply } = await createDevice(t)
  const firstReplyMarker = getCommentReplyPinMarker('root/comment', 'reply:one')
  const secondReplyMarker = getCommentReplyPinMarker('root/comment', 'reply:two')
  const commentIds = new Set(['reply:one', firstReplyMarker, 'reply:two', secondReplyMarker])

  assert.equal(commentIds.has('root/comment'), false)
  assert.equal(hasPinnedCommentReply(commentIds, 'root/comment'), true)
  assert.equal(hasPinnedCommentReply(commentIds, 'other-root'), false)

  commentIds.delete(firstReplyMarker)
  assert.equal(hasPinnedCommentReply(commentIds, 'root/comment'), true)

  commentIds.delete(secondReplyMarker)
  assert.equal(hasPinnedCommentReply(commentIds, 'root/comment'), false)
})

test('restores image-only pinned comments and replies with their attachments', async (t) => {
  const imageAttachment = {
    width: 120,
    height: 240,
    image: { sources: [{ url: 'https://images.test/animation.webp?rs=signed', width: 120, height: 240 }] },
    unavailableText: 'GIF unavailable',
    rendererContext: { accessibilityContext: { label: 'Comment image attachment' } }
  }
  for (const pinReply of [false, true]) {
    const { createCommentPinSnapshot, getCommentReplyPinMarker, loadCommentPins, mergePinnedCommentSnapshots, saveCommentPins } = await createDevice(t)
    const comment = { id: 'root', author: 'Viewer', text: '', replies: [] }
    const target = pinReply
      ? { id: 'reply', author: 'Reply viewer', text: '', replies: [], imageAttachment }
      : { ...comment, imageAttachment }
    if (pinReply) comment.replies.push(target)
    const root = pinReply ? comment : target
    const commentIds = new Set([target.id])
    if (pinReply) commentIds.add(getCommentReplyPinMarker(root.id, target.id))

    await saveCommentPins('profile:video', {
      commentIds,
      commentSnapshots: [createCommentPinSnapshot(root)]
    })
    const restored = await loadCommentPins('profile:video')
    const entries = mergePinnedCommentSnapshots([], restored.commentSnapshots)
    const restoredTarget = pinReply ? entries[0].comment.replies[0] : entries[0].comment
    assert.equal(entries[0].persisted, true)
    assert.equal(restoredTarget.text, '')
    assert.deepEqual(restoredTarget.imageAttachment, imageAttachment)
  }
})

test('validates pinned attachment data and excludes unrelated payload fields', async (t) => {
  const imageAttachment = {
    width: 120,
    height: '240',
    image: {
      sources: [
        null,
        { url: 'javascript:alert(1)' },
        { url: 'http://images.test/insecure.webp' },
        { url: 'https://' },
        { url: 'https://images.test/animation.webp', width: Infinity, height: -1, extra: 'omit' }
      ]
    },
    unavailableText: 'GIF unavailable',
    rendererContext: { accessibilityContext: { label: 'Comment image attachment' }, loggingContext: 'omit' },
    extra: 'omit'
  }
  const { createCommentPinSnapshot, handlers, loadCommentPins } = await createDevice(t)
  await handlers.mergeImported([{
    _id: 'profile:video',
    commentIds: ['pinned'],
    commentSnapshots: [{ id: 'pinned', author: 'Viewer', text: '', replies: [], imageAttachment }],
    updatedAt: 1
  }])
  assert.deepEqual((await loadCommentPins('profile:video')).commentSnapshots[0].imageAttachment, {
    width: 120,
    image: { sources: [{ url: 'https://images.test/animation.webp' }] },
    unavailableText: 'GIF unavailable',
    rendererContext: { accessibilityContext: { label: 'Comment image attachment' } }
  })
  for (const invalid of [null, [], 'invalid', {}, { unavailableText: true }, { image: { sources: [{ url: 'javascript:alert(1)' }] } }]) {
    assert.equal(createCommentPinSnapshot({
      id: 'pinned', author: 'Viewer', text: '', replies: [], imageAttachment: invalid
    }).imageAttachment, undefined)
  }
})

test('saves and restores attachments without URL.canParse', async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(URL, 'canParse')
  delete URL.canParse
  t.after(() => Object.defineProperty(URL, 'canParse', descriptor))
  const { createCommentPinSnapshot, loadCommentPins, saveCommentPins } = await createDevice(t)
  const imageAttachment = {
    image: {
      sources: [
        { url: 'https://' },
        { url: 'http://images.test/insecure.webp' },
        { url: 'https://images.test/animation.webp', width: 120, height: 240 }
      ]
    }
  }
  await saveCommentPins('profile:video', {
    commentIds: new Set(['pinned']),
    commentSnapshots: [createCommentPinSnapshot({ id: 'pinned', author: 'Viewer', text: '', replies: [], imageAttachment })]
  })
  assert.deepEqual((await loadCommentPins('profile:video')).commentSnapshots[0].imageAttachment.image.sources, [
    { url: 'https://images.test/animation.webp', width: 120, height: 240 }
  ])
})

test('keeps the removal of a video\'s last pin for sync and drops malformed snapshots', async (t) => {
  const { getCommentPinStorageKey, handlers, loadCommentPins, saveCommentPins } = await createDevice(t)
  const contentKey = getCommentPinStorageKey('profile-a', 'video-a')

  await saveCommentPins(contentKey, { commentIds: new Set(['comment-a']), commentSnapshots: [] })
  await saveCommentPins(contentKey, { commentIds: new Set(), commentSnapshots: [] })

  const [removal] = await handlers.find()
  assert.deepEqual({ ...removal, updatedAt: undefined }, { _id: contentKey, commentIds: [], commentSnapshots: [], updatedAt: undefined })
  assert.ok(removal.updatedAt > 0)
  assert.deepEqual(await loadCommentPins(contentKey), { commentIds: new Set(), commentSnapshots: [] })

  await handlers.mergeImported([{ _id: contentKey, commentIds: ['comment-a'], commentSnapshots: [{ id: 'comment-a' }], updatedAt: Date.now() + 1000 }])
  assert.deepEqual(await loadCommentPins(contentKey), {
    commentIds: new Set(['comment-a']),
    commentSnapshots: []
  })
})

test('syncing pins keeps the last change of each video, including unpinning, and pins saved before they synced', async (t) => {
  const server = { pins: null, uploads: 0 }
  const client = {
    getCommentPins: async () => structuredClone(server.pins),
    putCommentPins: async pins => { server.pins = structuredClone(pins); server.uploads++ }
  }
  const phone = await createDevice(t)
  const laptop = await createDevice(t)
  const first = phone.getCommentPinStorageKey('profile-a', 'video-a')
  const second = phone.getCommentPinStorageKey('profile-a', 'video-b')
  const pins = async (device, contentKey) => [...(await device.loadCommentPins(contentKey)).commentIds]
  const sync = device => pinEvents.syncCommentPins(client, device.handlers)

  // Pins saved before they synced have no time, so both devices' pins of a video stay.
  const legacy = (device, ids) => device.migrateLegacyCommentPins([], {
    getItem: () => JSON.stringify({ [first]: { commentIds: ids, commentSnapshots: [] } }),
    removeItem: () => {}
  })
  await legacy(phone, ['phone'])
  await legacy(laptop, ['laptop'])
  await laptop.saveCommentPins(second, { commentIds: new Set(['second']), commentSnapshots: [] })
  assert.equal(await sync(phone), 1)
  assert.equal(await sync(laptop), 2)
  await sync(phone)
  await sync(laptop)
  for (const device of [phone, laptop]) {
    assert.deepEqual(await pins(device, first), ['laptop', 'phone'])
    assert.deepEqual(await pins(device, second), ['second'])
  }

  // Unpinning the last comment of a video on one device unpins it everywhere, unless pinned again later.
  await laptop.saveCommentPins(second, { commentIds: new Set(), commentSnapshots: [] })
  await sync(laptop)
  const shown = []
  const stop = phone.onCommentPinsChanged(() => second, pins => shown.push([...pins.commentIds]))
  await sync(phone)
  stop()
  assert.deepEqual(shown, [[]], 'the open comments show the change')
  assert.deepEqual(await pins(phone, second), [])
  await phone.saveCommentPins(second, { commentIds: new Set(['again']), commentSnapshots: [] })
  await sync(phone)
  await sync(laptop)
  assert.deepEqual(await pins(laptop, second), ['again'])

  // A version no clock reaches cannot outrank a later unpin.
  server.pins = { ...server.pins, [second]: { ...server.pins[second], updatedAt: Number.MAX_SAFE_INTEGER } }
  await sync(laptop)
  await laptop.saveCommentPins(second, { commentIds: new Set(), commentSnapshots: [] })
  await sync(laptop)
  await sync(phone)
  assert.deepEqual(await pins(phone, second), [])

  // A sync that changes nothing uploads nothing.
  const uploads = server.uploads
  await sync(phone)
  await sync(laptop)
  assert.equal(server.uploads, uploads)
})

test('pins of older versions move into the data of their profiles once', async (t) => {
  const device = await createDevice(t)
  const storage = createMemoryStorage(JSON.stringify({
    'main:video:shared': { commentIds: ['a'], commentSnapshots: [] },
    'other:post:shared': { commentIds: ['b'], commentSnapshots: [] },
    'separate:video:own': { commentIds: ['c'], commentSnapshots: [{ id: 'c', author: 'Author', text: 'Text', replies: [] }] },
    'main:video:unpinned': { commentIds: [], commentSnapshots: [] },
    'main:video:broken': 'text',
    // Profile IDs can contain colons.
    'separate:video:video:colon': { commentIds: ['d'], commentSnapshots: [] }
  }))
  // Pinned again in this version, which the move must not undo
  await device.saveCommentPins('main:video:shared', { commentIds: new Set(['newer']), commentSnapshots: [] })

  await device.migrateLegacyCommentPins([{ _id: 'main' }, { _id: 'other' }, { _id: 'separate', separate: true }, { _id: 'separate:video', separate: true }], storage)
  assert.equal(storage.getItem(), null)
  assert.deepEqual((await device.handlersOf(null).find()).map(record => [record._id, record.commentIds]).sort(), [
    ['main:video:shared', ['newer']],
    ['other:post:shared', ['b']],
  ])
  assert.deepEqual((await device.handlersOf('separate').find()).map(record => [record._id, record.commentIds, record.commentSnapshots.length]), [
    ['separate:video:own', ['c'], 1],
  ])
  assert.deepEqual((await device.handlersOf('separate:video').find()).map(record => record._id), ['separate:video:video:colon'])

  // Malformed storage of an older version is dropped without moving anything.
  const malformed = createMemoryStorage('{not-json')
  const other = await createDevice(t)
  await other.migrateLegacyCommentPins([], malformed)
  assert.equal(malformed.getItem(), null)
  assert.deepEqual(await other.handlersOf(null).find(), [])
})

test('removing a profile unpins its comments, also for the devices it syncs with', async (t) => {
  const device = await createDevice(t)
  await device.saveCommentPins('removed:video:a', { commentIds: new Set(['a']), commentSnapshots: [] })
  await device.saveCommentPins('kept:video:a', { commentIds: new Set(['b']), commentSnapshots: [] })
  // Pinned on a device whose clock is ahead
  await device.handlers.mergeImported([{ _id: 'removed:video:ahead', commentIds: ['c'], commentSnapshots: [], updatedAt: Date.now() + 60_000 }])
  // Profiles whose IDs start like the removed one keep their pins.
  await device.saveCommentPins('removed:other:video:a', { commentIds: new Set(['d']), commentSnapshots: [] })
  await device.saveCommentPins('removed:video:video:b', { commentIds: new Set(['e']), commentSnapshots: [] })
  await device.removeProfileCommentPins('removed', ['kept', 'removed:video'])
  assert.deepEqual([...(await device.loadCommentPins('removed:video:video:b')).commentIds], ['e'])
  assert.deepEqual([...(await device.loadCommentPins('removed:video:ahead')).commentIds], [])
  assert.deepEqual([...(await device.loadCommentPins('removed:other:video:a')).commentIds], ['d'])
  assert.deepEqual([...(await device.loadCommentPins('removed:video:a')).commentIds], [])
  assert.deepEqual([...(await device.loadCommentPins('kept:video:a')).commentIds], ['b'])
  // A record without pins tells other devices to remove them, as an older pin there is older than it.
  const merged = sharedPins.mergeCommentPins(
    { 'removed:video:a': { commentIds: ['a'], commentSnapshots: [], updatedAt: 1 } },
    sharedPins.commentPinsByKey(await device.handlers.find())
  )
  assert.deepEqual(merged['removed:video:a'].commentIds, [])
})

test('devices with different copies of pins saved before they synced agree on one', () => {
  const contentKey = 'profile-a:video:video-a'
  const copy = (text, replies) => ({
    [contentKey]: {
      commentIds: ['root'],
      commentSnapshots: [{ id: 'root', author: 'Author', text, replies: replies.map(id => ({ id, author: 'Replier', text: id, replies: [] })) }],
      updatedAt: 0
    }
  })
  const phone = copy('Phone copy', ['phone-reply'])
  const laptop = copy('Laptop copy', ['laptop-reply'])
  const merged = sharedPins.mergeCommentPins(phone, laptop)
  assert.deepEqual(sharedPins.mergeCommentPins(laptop, phone), merged)
  assert.deepEqual(sharedPins.mergeCommentPins(merged, phone), merged)
  assert.deepEqual(sharedPins.mergeCommentPins(merged, laptop), merged)
  // Replies pinned on either device keep their copies.
  assert.deepEqual(merged[contentKey].commentSnapshots[0].replies.map(reply => reply.id), ['laptop-reply', 'phone-reply'])
})

test('synced pins are sanitized like saved ones', () => {
  const contentKey = 'profile-a:video:video-a'
  const merged = sharedPins.mergeCommentPins({
    [contentKey]: {
      commentIds: ['comment-a', 1],
      commentSnapshots: [{ id: 'comment-a', author: 'Author', text: 'Text', replies: [], authorThumb: 5, imageAttachment: { image: { sources: [{ url: 'http://insecure.test/a.png' }] } } }],
      updatedAt: 2
    },
    'not-a-pin-state': 'text'
  })
  assert.deepEqual(Object.keys(merged), [contentKey])
  assert.deepEqual(merged[contentKey].commentIds, ['comment-a'])
  assert.equal(merged[contentKey].commentSnapshots[0].authorThumb, undefined)
  assert.equal(merged[contentKey].commentSnapshots[0].imageAttachment, undefined)
})
