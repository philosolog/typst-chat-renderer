import type { EngineInterface, Register } from 'claude-code'

import { split, type Atom, type Line } from './split'

type Kind = 'typst' | 'latex' | 'inline'
type Rendered = { svg: string } | { error: string }
type Slot = { root: string; preamble: string; hint?: string }

// A block can be hostile, and one can fill gigabytes in under a second. macOS
// ignores `ulimit -v`, so a watchdog stops Typst past 512 MB or about 10 seconds.
// It outlives this shell, so Typst is stopped even if the app kills the shell.
// The app started from the Dock may not have Homebrew on its PATH.
const COMPILE = `
PATH=$PATH:/opt/homebrew/bin:/usr/local/bin
exec 3<&0
typst compile "$@" <&3 &
pid=$!
(
  i=0
  while [ $i -lt 180 ]; do
    kill -0 $pid || exit
    [ "$(ps -o rss= -p $pid)" -gt 524288 ] && break
    sleep 0.05
    i=$((i + 1))
  done
  kill -9 $pid
) >/dev/null 2>&1 3<&- &
wait $pid
code=$?
[ $code -eq 137 ] && echo 'error: stopped, as it used too much memory or time' >&2
exit $code`
const MAX_AT_ONCE = 4
const MAX_SVG_CHARS = 131072
// The desktop app silently drops a drawing of roughly 250,000 characters.
const MAX_MESSAGE_CHARS = 230_000
const NBSP = '\u00a0'
const DEFAULT_FOLDER = '~/.claude/typst'
const EMPTY_FOLDER = '/var/empty'

const PAGE = '#set page(width: auto, height: auto, margin: 4pt, fill: none)\n'
// Shrinks to fit a formula, wraps prose at 16cm. Measured within the 16cm, as
// a block 100% wide has no width in unbounded space.
const FIT = '#show: body => context block(width: measure(width: 16cm, body).width, body)\n'
const MITEX = '#import "@preview/mitex:0.2.8": mitex\n'
// The app centers a formula on its line of text. Padding the shorter side
// puts the formula's baseline 0.32em below its center, where the text's is.
// Without the bounds, Typst sizes a formula by its font and cuts off tall ones.
const INLINE_BODY = `#set page(margin: 0pt)
#set text(top-edge: "bounds", bottom-edge: "bounds")
#context {
  let depth = measure(box(width: 0pt, height: 100pt) + eq).height - 100pt
  let ascent = measure(eq).height - depth
  let axis = 0.32em.to-absolute()
  let half = calc.max(ascent - axis, depth + axis)
  pad(top: half - ascent + axis, bottom: half - depth - axis, x: 0.5pt, eq)
}`

const NOTE =
  'In this app, LaTeX math in your replies is drawn typeset: inline $...$ or \\(...\\), and display $$...$$ or \\[...\\]. ' +
  'Math in tables and quotes is not drawn, nor are TikZ or \\ce. ' +
  'A top-level ```typst code block is drawn as Typst output with a Copy button: use one when the user wants Typst. Inline Typst is not drawn. ' +
  'To show Typst source without drawing it, use a ```text block.'

// Typst reads files only under --root, and replies can be shaped by untrusted
// text. So the root is the folder the person chose, or else one that is
// always empty.
async function readSlot($: EngineInterface, folder: string): Promise<Slot> {
  const root = folder.replace(/^~(?=\/|$)/, (await $.env.get('HOME')) ?? '~').replace(/(.)\/+$/, '$1')
  const has = (name: string) => $.fs.exists(`${root}/${name}`).catch(() => false)
  if (await has('preamble.typ')) return { root, preamble: `${await $.fs.read(`${root}/preamble.typ`)}\n` }
  // A Typst package's own folder works as it is.
  if (await has('lib.typ')) return { root, preamble: '#import "/lib.typ": *\n' }
  const hint = folder === DEFAULT_FOLDER ? '' : `hint: the preamble folder ${root} has no preamble.typ or lib.typ`
  return { root: EMPTY_FOLDER, preamble: '', hint }
}

function documentsFor(kind: Kind, source: string, preamble: string): string[] {
  // A block with its own `#set page` or `#set document` cannot sit inside the fitting container.
  if (kind === 'typst') return [preamble + PAGE + FIT + source, preamble + PAGE + source]
  const eq = `mitex(${JSON.stringify(source)}, block: ${kind === 'latex'})`
  return [PAGE + MITEX + (kind === 'latex' ? `#${eq}` : `#let eq = ${eq}\n${INLINE_BODY}`)]
}

let running = 0
const waiting: (() => void)[] = []

async function run($: EngineInterface, root: string, stdin: string, flags: string[]) {
  if (running < MAX_AT_ONCE) running++
  else await new Promise<void>(resolve => waiting.push(resolve))
  try {
    return await $.process.run(['/bin/sh', '-c', COMPILE, 'sh', '--root', root, ...flags, '--format', 'svg', '-', '-'], { stdin, timeoutMs: 20_000 })
  } finally {
    // The next in line takes over this place.
    const next = waiting.shift()
    if (next) next()
    else running--
  }
}

// Formulas share one message's size limit, so each is made about half as long.
function shrink(svg: string): string {
  const ids = new Map<string, string>()
  return svg
    .replace(/(id="|href="#)([^"]+)"/g, (_, before: string, id: string) => {
      if (!ids.has(id)) ids.set(id, `g${ids.size}`)
      return `${before}${ids.get(id)}"`
    })
    .replace(/url\(#([^)]+)\)/g, (whole, id: string) => (ids.has(id) ? `url(#${ids.get(id)})` : whole))
    .replace(/ fill-rule="nonzero"/g, '')
    .replace(/(<use [^>]*?) x="0" y="0"/g, '$1')
    .replace(/\d+\.\d{3,}/g, number => String(Number(Number(number).toFixed(2))))
    .replace(/ d="[^"]*"/g, path => path.replace(/\b0\./g, '.').replace(/ ?([a-zA-Z]) ?/g, '$1').replace(/^d=/, ' d='))
}

async function compile($: EngineInterface, kind: Kind, source: string, slot: Slot): Promise<Rendered> {
  const [first, unfitted] = documentsFor(kind, source, slot.preamble)
  // Skipping the system fonts takes a formula from 135 ms to 15 ms. Only
  // text such as Japanese needs them.
  const flags = kind !== 'typst' && /^[\x00-\x7f]*$/.test(source) ? ['--ignore-system-fonts'] : []
  // LaTeX can carry Typst code through mitex and needs no files of the person's.
  const root = kind === 'typst' ? slot.root : EMPTY_FOLDER
  let out = await run($, root, first!, flags)
  if (unfitted && out.stderr.includes('not allowed inside of containers')) out = await run($, root, unfitted, flags)
  // Thrown, so that it is tried again: the network may be back.
  if (out.exitCode !== 0 && /failed to download|downloading/.test(out.stderr)) throw new Error('a Typst package could not be downloaded')
  if (out.exitCode === 127) throw new Error('Typst is not installed')
  if (out.exitCode !== 0) {
    const lines = out.stderr.split('\n').filter(line => /^\s*(error:|= hint:|hint:)/.test(line))
    if (kind === 'typst' && slot.hint) lines.push(slot.hint)
    return { error: lines.join('\n') || 'Typst failed without an error message.' }
  }
  // Default black ink follows the light or dark theme; other colors stay.
  // White paper turns dark too, but only in a drawing with no other color, as
  // white on a colored box must stay white.
  const isMonochrome = !/(fill|stroke)="#(?!([0-9a-f]{2})\2\2([0-9a-f]{2})?")/.test(out.stdout)
  const paper = isMonochrome ? '[fill="#ffffff"]{fill:#262624}' : ''
  const svg = shrink(out.stdout)
    // A link could carry text of the preamble folder to a website.
    .replace(/ (xlink:)?href="(?!#|data:image\/)[^"]*"/g, '')
    .replace(/(fill|stroke)="#000000([0-9a-f]{2})?"/g, (_, paint: string, alpha?: string) =>
      alpha ? `${paint}="currentColor" ${paint}-opacity="${(parseInt(alpha, 16) / 255).toFixed(2)}"` : `${paint}="currentColor"`)
    .replace(/(<svg[^>]*>)/, `$1<style>svg{color:#1f1f1e}@media(prefers-color-scheme:dark){svg{color:#ececea}${paper}}</style>`)
  return svg.length > MAX_SVG_CHARS ? { error: 'This drawing is too large for the app to show.' } : { svg }
}

const cache = new Map<string, Promise<Rendered>>()

function render($: EngineInterface, kind: Kind, source: string, slot: Slot): Promise<Rendered> {
  const key = `${kind}\n${kind === 'typst' ? slot.root + slot.preamble : ''}\n${source}`
  let result = cache.get(key)
  if (!result) {
    result = compile($, kind, source, slot).catch(error => {
      // Not a Typst error, so the next drawing tries again.
      cache.delete(key)
      return { error: `Could not run typst: ${String(error)}` }
    })
    cache.set(key, result)
  }
  return result
}

export const register: Register = (on, options) => {
  const folder = String(options.preambleFolder || DEFAULT_FOLDER)

  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    // The app attaches after the session starts, often too late for the first
    // prompt, which then stands for the whole conversation. So its launch counts too.
    const isDesktop = e.surfaces.includes('desktop') || (await $.env.get('CLAUDE_CODE_ENTRYPOINT')) === 'claude-desktop'
    if (!isDesktop) return composed
    const { root, preamble } = await readSlot($, folder)
    const text = preamble
      ? `${NOTE}\nEvery \`\`\`typst block is compiled after the user's preamble, so use what it defines and do not repeat it in the block. Its "/" is ${root}, where you can look up its functions:\n${preamble}`
      : NOTE
    return { sections: [...composed.sections, { id: 'typst-chat-renderer:rendering', text, scope: 'session' as const }] }
  })

  on('ui.render', { component: ['AssistantMessage', 'UserMessage'] }, async ($, e, next) => {
    if (e.surface !== 'desktop') return next(e)
    const pieces = split(e.props.text)
    if (pieces.every(piece => piece.kind === 'md')) return next(e)

    const { Box, Text, Markdown, Svg, Button, Link } = $.ui.resolve(e)
    const wanted = pieces.flatMap((piece): [Kind, string][] => {
      if (piece.kind === 'md') return []
      if (piece.kind !== 'rich') return [[piece.kind, piece.text]]
      return piece.lines.flatMap(l => l.words.flatMap(w => w.atoms.flatMap((a): [Kind, string][] => (a.kind === 'math' ? [['inline', a.tex]] : []))))
    })
    const slot = await readSlot($, folder)
    const results = new Map(await Promise.all(wanted.map(async ([kind, source]) => [`${kind}\n${source}`, await render($, kind, source, slot)] as const)))
    let room = MAX_MESSAGE_CHARS - 4 * e.props.text.length
    const take = (kind: Kind, source: string): Rendered => {
      const result = results.get(`${kind}\n${source}`)!
      if ('error' in result) return result
      room -= result.svg.length
      return room < 0 ? { error: 'This message has too many drawings for the app to show.' } : result
    }

    const drawBlock = (kind: 'typst' | 'latex', source: string, index: number) => {
      const result = take(kind, source)
      const name = kind === 'typst' ? 'Typst' : 'LaTeX'
      return (
        <Box flexDirection="column" alignItems="flex-start" gap={1}>
          {'svg' in result ? (
            <Svg source={result.svg} alt={source} />
          ) : (
            <Box flexDirection="column">
              <Markdown text={`\`\`\`\`${kind}\n${source}\n\`\`\`\``} />
              <Text color="red">{result.error}</Text>
            </Box>
          )}
          <Box flexDirection="row">
            <Button
              key={`copy-${index}`}
              label={`Copy ${name}`}
              plain
              dimColor
              onPress={async press => {
                const { isCopied } = await $.ui.copy({ text: source, surface: press.surface })
                $.ui.toast(isCopied ? `${name} copied` : 'Could not copy')
              }}
            />
          </Box>
        </Box>
      )
    }

    const drawAtom = (atom: Atom, isHeading: boolean) => {
      if (atom.kind === 'code') return <Box mono><Text backgroundColor="#80808029">{atom.text}</Text></Box>
      if (atom.kind === 'link') return <Link href={atom.href} label={atom.text} />
      if (atom.kind === 'text') return <Text {...atom.style} {...(isHeading ? { bold: true } : {})}>{atom.text}</Text>
      const result = take('inline', atom.tex)
      return 'svg' in result ? <Svg source={result.svg} alt={atom.tex} /> : <Text>{atom.source}</Text>
    }

    const drawLine = (line: Line) => (
      <Box flexDirection="row" marginLeft={line.indent + (line.marker ? 1 : 0)}>
        {line.marker && <Text>{line.marker + NBSP + NBSP}</Text>}
        <Box flexDirection="row" flexWrap="wrap" alignItems="center" flexShrink={1}>
          {line.words.map(word => (
            <Box flexDirection="row" alignItems="center">
              {word.atoms.map(atom => drawAtom(atom, line.isHeading))}
              {word.hasSpace && <Text>{NBSP}</Text>}
            </Box>
          ))}
        </Box>
      </Box>
    )

    const drawn = pieces.map((piece, i) => {
      if (piece.kind === 'rich') return <Box flexDirection="column">{piece.lines.map(drawLine)}</Box>
      if (piece.kind !== 'md') return drawBlock(piece.kind, piece.text, i)
      // The app's own bubble holds the text and its controls, so a message of
      // the person's keeps it and gains only the drawings.
      return e.component === 'UserMessage' ? null : <Markdown text={piece.text} />
    })
    return (
      <Box flexDirection="column" gap={1}>
        {e.component === 'UserMessage' && (await next(e))}
        {drawn}
      </Box>
    )
  })
}
