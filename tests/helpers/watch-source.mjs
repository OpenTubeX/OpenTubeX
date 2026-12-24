import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const directory = new URL('../../src/renderer/views/Watch/', import.meta.url)
const component = readFileSync(new URL('Watch.js', directory), 'utf8')

/**
 * The Watch view with the computed properties and methods from its modules put
 * back where `Watch.js` spreads them, so that tests can cut out a member by its
 * name wherever it lives.
 */
export const watchSource = component.replace(/^ {4}\.\.\.(\w+?)(Computed|Methods),$/gm, (spread, name, kind) => {
  const file = new RegExp(`import \\{[^}]*\\b${name}${kind}\\b[^}]*\\} from '\\./(\\w+)'`).exec(component)?.[1]
  const [, members] = new RegExp(`^export const ${name}${kind} = \\{\\n([^]*?)\\n\\}$`, 'm')
    .exec(readFileSync(new URL(`${file}.js`, directory), 'utf8'))
  return `${members.replace(/^(?=.)/gm, '  ')}${members.endsWith(',') ? '' : ','}`
})

/**
 * Some of the Watch view's members, to put into an object literal.
 * @param {...string} names
 */
export function watchMembers(...names) {
  return names.map(name => {
    const [member] = new RegExp(`^ {4}(?:async )?${name}(?:\\(|:)[^]*?^ {4}\\},?$`, 'm').exec(watchSource) ?? []
    assert.ok(member, `The Watch view has no member ${name}`)
    return `${member.replace(/,$/, '')},`
  }).join('\n')
}
