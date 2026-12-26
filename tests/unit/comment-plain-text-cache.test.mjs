import assert from 'node:assert/strict'
import test from 'node:test'
import { reactive, toRaw } from 'vue'

import { setUpComponent } from '../helpers/mount-component.mjs'

async function createParser () {
  let parses = 0
  class DOMParser {
    parseFromString (html) {
      parses++
      // The cache only needs to see that the parser ran; mark its output.
      return { body: { textContent: `parsed:${html}` } }
    }
  }
  const { getCommentPlainText } = await setUpComponent('src/renderer/components/CommentSection/CommentSection.vue', { stand: { DOMParser, store: { getters: { getActiveProfile: {} } }, loadCommentPins: async () => [] } })
  return { getCommentPlainText, parses: () => parses }
}

test('parses each HTML comment once while its text is unchanged', async () => {
  const { getCommentPlainText, parses } = await createParser()
  const comments = reactive([{ text: 'see <a>1:23</a>' }, { text: 'a &amp; b' }])

  assert.equal(getCommentPlainText(comments[0]), 'parsed:see <a>1:23</a>')
  assert.equal(getCommentPlainText(comments[1]), 'parsed:a &amp; b')
  assert.equal(getCommentPlainText(comments[0]), 'parsed:see <a>1:23</a>')
  assert.equal(getCommentPlainText(toRaw(comments)[0]), 'parsed:see <a>1:23</a>', 'raw and reactive views share one entry')
  assert.equal(parses(), 2)
})

test('skips DOMParser for plain text and missing text', async () => {
  const { getCommentPlainText, parses } = await createParser()

  assert.equal(getCommentPlainText(reactive({ text: 'see 1:23' })), 'see 1:23')
  assert.equal(getCommentPlainText(reactive({})), '')
  assert.equal(parses(), 0)
})

test('re-parses a comment when its text changes', async () => {
  const { getCommentPlainText, parses } = await createParser()
  const comment = reactive({ text: '<b>before</b>' })

  assert.equal(getCommentPlainText(comment), 'parsed:<b>before</b>')
  comment.text = '<b>after</b>'
  assert.equal(getCommentPlainText(comment), 'parsed:<b>after</b>')
  assert.equal(parses(), 2)
})
