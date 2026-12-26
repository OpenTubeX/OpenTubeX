import assert from 'node:assert/strict'
import test from 'node:test'
import { threadCpuMilliseconds } from '../helpers/cpu-time.mjs'
import { setUpComponent } from '../helpers/mount-component.mjs'

async function displayText(inputHtml) {
  const bindings = await setUpComponent('src/renderer/components/FtTimestampCatcher.vue', {
    props: { inputHtml },
    stand: {
      useRouter: () => ({
        currentRoute: { value: { params: { id: 'video' }, path: '/watch/video', query: {} } },
        resolve: ({ path, query }) => ({ href: `#${path}?timestamp=${query.timestamp}` }),
      }),
    },
  })
  return bindings.displayText.value
}

const link = (time, text) => `<a tabindex="0" href="#/watch/video?timestamp=${time}" data-time="${time}">${text}</a>`

test('links minute and hour timestamps', async () => {
  assert.equal(
    await displayText('Intro 0:05, part 12:34 and 1:02:03 until 10:00:00:00'),
    `Intro ${link(5, '0:05')}, part ${link(754, '12:34')} and ${link(3723, '1:02:03')} until ${link(36000, '10:00:00')}:00`
  )
})

test('scans long digit runs from remote text in linear time', async () => {
  const digits = '1'.repeat(100_000)
  const started = threadCpuMilliseconds()
  assert.equal(await displayText(`${digits} ${digits}:`), `${digits} ${digits}:`)
  const elapsed = threadCpuMilliseconds() - started
  assert.ok(elapsed < 1000, `scanning took ${Math.round(elapsed)} ms of CPU time`)
})

test('leaves times in tag attributes unchanged', async () => {
  const linked = '<a href="http://192.168.0.1:8080/?t=12:34">website</a>'
  assert.equal(await displayText(`${linked} from 0:05`), `${linked} from ${link(5, '0:05')}`)
})

test('leaves times in the label of links that show one instead of their URL', async () => {
  const linked = '<a tabindex="0" href="https://www.youtube.com/watch?v=AAAAAAAAAAA" data-link-icon="youtube"><img src="data:image/svg+xml;charset=utf-8,%3Csvg%3E" alt="" width="18" height="18">A 10:00 timer</a>'
  assert.equal(await displayText(`${linked} from 0:05`), `${linked} from ${link(5, '0:05')}`)
})
