import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { split } from '../hooks/split'

const BLOCK = '```typst\n$ x^2 $\n```'
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><path fill="#000000"/></svg>'
const ok = { exitCode: 0, stdout: SVG, stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
const reply = (text: string) =>
  ({ plugin: 'typst-chat-renderer', surface: 'desktop', component: 'AssistantMessage', props: { text, isFirstOfReply: true } }) as const

const noPreamble = (on: On) => {
  on('env.get', () => ({ value: '/home/me' }))
  on('fs.exists', () => ({ value: false }))
}

test('splits only closed top-level typst fences', () => {
  expect(split(`a\n\n${BLOCK}\n\nb`).map(p => p.kind)).toEqual(['md', 'typst', 'md'])
  expect(split('```typst\n$ x').map(p => p.kind)).toEqual(['md'])
  expect(split('````md\n' + BLOCK + '\n````').map(p => p.kind)).toEqual(['md'])
  expect(split('```python\nx = 1\n```').map(p => p.kind)).toEqual(['md'])
})

test('draws a block and copies its exact source', async ($, on) => {
  noPreamble(on)
  let copied = ''
  on('process.run', () => ({ value: ok }))
  on('ui.toast', () => ({ value: undefined }) as never)
  on('ui.copy', (_, e) => {
    copied = e.text
    return { value: { isCopied: true } }
  })
  const ui = await $.ui.mount(reply(`Before\n\n${BLOCK}\n\nAfter`))
  expect(await ui.findAll({ type: 'Svg' })).toHaveLength(1)
  expect(await ui.findAll({ type: 'Markdown' })).toHaveLength(2)
  await ui.press({ key: 'copy-1' })
  expect(copied).toBe('$ x^2 $')
  await ui.unmount()
})

test('shows the source and the error of a block that fails', async ($, on) => {
  noPreamble(on)
  on('process.run', () => ({ value: { ...ok, exitCode: 1, stdout: '', stderr: 'error: unknown variable: foo\n  x' } }))
  const ui = await $.ui.mount(reply('```typst\n#foo\n```'))
  expect(await ui.findAll({ type: 'Svg' })).toHaveLength(0)
  expect(await ui.find({ type: 'Text', text: /unknown variable: foo/ })).toBeDefined()
  await ui.unmount()
})

test('keeps your own bubble and draws under it', async ($, on) => {
  noPreamble(on)
  on('process.run', () => ({ value: ok }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>native bubble</Text>
  })
  const ui = await $.ui.mount({
    plugin: 'typst-chat-renderer', surface: 'desktop', component: 'UserMessage',
    props: { text: '```typst\n$ y $\n```', origin: { kind: 'composer' }, isExpanded: true } as never,
  })
  expect(await ui.find({ type: 'Text', text: /native bubble/ })).toBeDefined()
  expect(await ui.findAll({ type: 'Svg' })).toHaveLength(1)
  await ui.unmount()
})

const kinds = (text: string) => split(text).map(p => p.kind)

test('finds LaTeX and leaves dollars, code and tables alone', () => {
  expect(kinds('Let $x^2$ be.\n\n$$\ny\n$$\n\nPlain.')).toEqual(['rich', 'latex', 'md'])
  expect(kinds('\\[ a \\] and \\(b\\)')).toEqual(['latex', 'rich'])
  expect(kinds('```math\nx\n```')).toEqual(['latex'])
  expect(kinds('\\begin{align*}a &= b\\end{align*}')).toEqual(['latex'])
  for (const plain of ['It costs $5 and $10.', 'Run `echo $A$B`.', '```sh\necho $x$ $$y$$\n```', '    ```sh\n    $x$\n    ```', 'Escaped \\$x\\$.', '| $x$ |\n|---|', '`$$` and `$$`'])
    expect(kinds(plain)).toEqual(['md'])
})

test('keeps styles, lists and punctuation around inline math', () => {
  const [piece] = split('- **bold $x$**, snake_case_name\n  more `a b`\n- [t](https://a.b/) *it*')
  if (piece?.kind !== 'rich') throw new Error('not rich')
  expect(piece.lines).toHaveLength(2)
  const [bold, x, snake] = piece.lines[0]!.words
  expect(bold!.atoms).toEqual([{ kind: 'text', text: 'bold', style: { bold: true } }])
  expect(x!.atoms.map(a => a.kind)).toEqual(['math', 'text'])
  expect(snake!.atoms.map(a => ('text' in a ? a.text : '')).join('')).toBe('snake_case_name')
  expect(piece.lines[1]!.words[0]!.atoms[0]!.kind).toBe('link')
})

test('draws LaTeX in the line and on its own, and shows a bad formula as typed', async ($, on) => {
  noPreamble(on)
  on('process.run', (_, e) => ({ value: JSON.stringify(e).includes('bad') ? { ...ok, exitCode: 1, stdout: '', stderr: 'error: no' } : ok }))
  const ui = await $.ui.mount(reply('Let $x$ and $\\bad$.\n\n$$y$$'))
  expect(await ui.findAll({ type: 'Svg' })).toHaveLength(2)
  expect(await ui.find({ type: 'Text', text: /\$\\bad\$/ })).toBeDefined()
  expect(await ui.findAll({ type: 'Button' })).toHaveLength(1)
  await ui.unmount()
})

test('compiles after the preamble, reads only its folder, and copies the block alone', async ($, on) => {
  const runs: { root: string; stdin: string }[] = []
  let copied = ''
  on('env.get', () => ({ value: '/home/me' }))
  on('fs.exists', () => ({ value: true }))
  on('fs.read', () => ({ value: '#import "/preamble/lib.typ": *' }))
  on('process.run', (_, e) => {
    runs.push({ root: e.argv[e.argv.indexOf('--root') + 1]!, stdin: JSON.stringify(e) })
    return { value: ok }
  })
  on('ui.toast', () => ({ value: undefined }) as never)
  on('ui.copy', (_, e) => {
    copied = e.text
    return { value: { isCopied: true } }
  })
  const ui = await $.ui.mount(reply('```typst\n#theorem[Hi]\n```'))
  expect(runs).toHaveLength(1)
  expect(runs[0]!.root).toBe('/home/me/.claude/typst')
  expect(runs[0]!.stdin).toContain('lib.typ')
  await ui.press({ key: 'copy-0' })
  expect(copied).toBe('#theorem[Hi]')
  await ui.unmount()
})

test('uses the folder the person chose, and a package folder as it is', { options: { preambleFolder: '~/notes/mine/' } }, async ($, on) => {
  let ran = { root: '', stdin: '' }
  on('env.get', () => ({ value: '/home/me' }))
  on('fs.exists', (_, e) => ({ value: e.path === '/home/me/notes/mine/lib.typ' }))
  on('process.run', (_, e) => {
    ran = { root: e.argv[e.argv.indexOf('--root') + 1]!, stdin: JSON.stringify(e) }
    return { value: ok }
  })
  const ui = await $.ui.mount(reply('```typst\n#theorem[Yo]\n```'))
  expect(ran.root).toBe('/home/me/notes/mine')
  expect(ran.stdin).toContain('/lib.typ')
  await ui.unmount()
})

test('says so when the chosen folder has no preamble', { options: { preambleFolder: '/nowhere' } }, async ($, on) => {
  noPreamble(on)
  on('process.run', () => ({ value: { ...ok, exitCode: 1, stdout: '', stderr: 'error: unknown variable: theorem' } }))
  const ui = await $.ui.mount(reply('```typst\n#theorem[Oh]\n```'))
  expect(await ui.find({ type: 'Text', text: /\/nowhere has no preamble\.typ or lib\.typ/ })).toBeDefined()
  await ui.unmount()
})

test('drops web links but keeps glyphs and pictures', async ($, on) => {
  noPreamble(on)
  on('process.run', () => ({ value: { ...ok, stdout: '<svg><a href="https://x.test/?q=secret" xlink:href="https://x.test/?q=secret"></a><use xlink:href="#ab"/><image xlink:href="data:image/png;base64,AA"/></svg>' } }))
  const ui = await $.ui.mount(reply('```typst\n#link("https://x.test")[L]\n```'))
  const drawn = JSON.stringify(await ui.find({ type: 'Svg' }))
  expect(drawn).not.toContain('secret')
  expect(drawn).toContain('#g0')
  expect(drawn).toContain('data:image/png')
  await ui.unmount()
})

test('tells Claude what is drawn, even before the desktop app attaches', async ($, on) => {
  let entrypoint = 'claude-desktop'
  on('env.get', (_, e) => ({ value: e.name === 'CLAUDE_CODE_ENTRYPOINT' ? entrypoint : '/home/me' }))
  on('fs.exists', () => ({ value: false }))
  on('prompt.compose', () => ({ sections: [] }))
  const facts = { model: 'claude-opus-5-6', promptModel: 'claude-opus-5-6', tools: [], outputStyle: null, traits: [] }
  const ids = async (surfaces: ('desktop' | 'terminal')[]) => (await $.prompt.compose({ ...facts, surfaces })).sections.map(s => s.id)
  const note = ['typst-chat-renderer:rendering']
  expect(await ids([])).toEqual(note)
  entrypoint = 'cli'
  expect(await ids(['desktop'])).toEqual(note)
  expect(await ids(['terminal'])).toEqual([])
})
