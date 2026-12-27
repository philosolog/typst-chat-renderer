export type Style = { bold?: true; italic?: true; strikethrough?: true }
export type Atom =
  | { kind: 'text'; text: string; style: Style }
  | { kind: 'code'; text: string }
  | { kind: 'link'; text: string; href: string }
  | { kind: 'math'; tex: string; source: string }
// A word is what no line may break inside, such as a formula and its comma.
export type Word = { atoms: Atom[]; hasSpace: boolean }
export type Line = { indent: number; marker: string; isHeading: boolean; words: Word[] }
export type Piece =
  | { kind: 'md'; text: string }
  | { kind: 'typst'; text: string }
  | { kind: 'latex'; text: string }
  | { kind: 'rich'; lines: Line[] }

const CODE = '(?<code>(?<ticks>`+)[\\s\\S]*?[^`]\\k<ticks>(?!`))'
const DISPLAY =
  '\\$\\$(?<dollars>[\\s\\S]+?)\\$\\$|\\\\\\[(?<brackets>[\\s\\S]+?)\\\\\\]|(?<env>\\\\begin\\{(?<name>(?:equation|align|gather|multline)\\*?)\\}[\\s\\S]+?\\\\end\\{\\k<name>\\})'
// Pandoc's rule, which leaves "$5 and $10" alone: no space inside either
// dollar, and no digit after the closing one.
const INLINE = '\\$(?![\\s$])(?<inline>(?:\\\\.|[^$\\\\`])+?)(?<!\\s)\\$(?![\\d$])|\\\\\\((?<parens>.+?)\\\\\\)'

const blockScanner = () => new RegExp(`${CODE}|\\\\\\$|${DISPLAY}`, 'g')
const inlineScanner = () =>
  new RegExp(`${CODE}|\\\\(?<escaped>[\\\\$*_\`~#\\[\\]])|${INLINE}|\\[(?<label>[^\\]\\n]+)\\]\\((?<href>https:[^\\s)]+)\\)|(?<mark>\\*\\*|__|~~|\\*|_)|(?<space>\\s+)`, 'g')

function hasInlineMath(text: string): boolean {
  return [...text.matchAll(inlineScanner())].some(m => m.groups!.inline ?? m.groups!.parens)
}

function wordsOf(text: string): Word[] {
  const words: Word[] = []
  let atoms: Atom[] = []
  const style: Style = {}
  const add = (value: string) => {
    if (value) atoms.push({ kind: 'text', text: value, style: { ...style } })
  }
  const toggle = (mark: string, start: number): boolean => {
    const key = mark === '~~' ? 'strikethrough' : mark.length === 2 ? 'bold' : 'italic'
    const before = text[start - 1] ?? ' '
    const after = text[start + mark.length] ?? ' '
    if (style[key]) {
      if (/\s/.test(before)) return false
      delete style[key]
      return true
    }
    // snake_case and a lone * stay as typed.
    if (/\s/.test(after) || (mark[0] === '_' && /\w/.test(before)) || !text.includes(mark, start + mark.length + 1)) return false
    style[key] = true
    return true
  }

  let at = 0
  for (const m of text.matchAll(inlineScanner())) {
    const g = m.groups!
    add(text.slice(at, m.index))
    at = m.index + m[0].length
    const tex = g.inline ?? g.parens
    if (g.space) {
      if (atoms.length) words.push({ atoms, hasSpace: true })
      atoms = []
    } else if (tex) atoms.push({ kind: 'math', tex, source: m[0] })
    else if (g.code) atoms.push({ kind: 'code', text: g.code.slice(g.ticks!.length, -g.ticks!.length).trim() })
    else if (g.href) atoms.push({ kind: 'link', text: g.label!, href: g.href })
    else if (g.escaped) add(g.escaped)
    else if (!toggle(m[0], m.index)) add(m[0])
  }
  add(text.slice(at))
  if (atoms.length) words.push({ atoms, hasSpace: false })
  return words
}

function linesOf(block: string): Line[] {
  const raw: { indent: number; marker: string; isHeading: boolean; text: string }[] = []
  for (const line of block.split('\n')) {
    const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line)
    const heading = /^#{1,6}\s+(.*)$/.exec(line)
    const last = raw[raw.length - 1]
    if (item) raw.push({ indent: item[1]!.length, marker: /\d/.test(item[2]!) ? item[2]! : '•', isHeading: false, text: item[3]! })
    else if (heading) raw.push({ indent: 0, marker: '', isHeading: true, text: heading[1]! })
    else if (last && !last.isHeading) last.text += ` ${line.trim()}`
    else raw.push({ indent: 0, marker: '', isHeading: false, text: line.trim() })
  }
  return raw.map(({ text, ...line }) => ({ ...line, words: wordsOf(text) }))
}

function prose(text: string): Piece[] {
  const pieces: Piece[] = []
  const paragraphs = (chunk: string) => {
    for (const block of chunk.split(/\n[ \t]*\n/)) {
      // shortcut: math in a table or quote stays as source, draw those when needed
      const isLeft = /^\s*[|>]/m.test(block) || !hasInlineMath(block)
      if (block.trim()) pieces.push(isLeft ? { kind: 'md', text: block } : { kind: 'rich', lines: linesOf(block) })
    }
  }
  let at = 0
  for (const m of text.matchAll(blockScanner())) {
    const tex = m.groups!.dollars ?? m.groups!.brackets ?? m.groups!.env
    if (!tex?.trim()) continue
    paragraphs(text.slice(at, m.index))
    pieces.push({ kind: 'latex', text: tex.trim() })
    at = m.index + m[0].length
  }
  paragraphs(text.slice(at))
  return pieces
}

// Splits a message into what the app draws and what the mod draws. Walks the
// fences line by line, so math or a typst fence quoted in other code stays code.
export function split(text: string): Piece[] {
  const pieces: Piece[] = []
  let lines: string[] = []
  let fence: { mark: string; opening: string; kind: 'typst' | 'latex' | null } | null = null
  const add = (...added: Piece[]) => {
    for (const piece of added) {
      const last = pieces[pieces.length - 1]
      // One Markdown element for neighbors, so a list keeps its numbering.
      if (piece.kind === 'md' && last?.kind === 'md') pieces[pieces.length - 1] = { kind: 'md', text: `${last.text}\n\n${piece.text}` }
      else pieces.push(piece)
    }
  }

  for (const line of text.split('\n')) {
    if (!fence) {
      const open = /^(\s*)(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/.exec(line)
      if (!open) {
        lines.push(line)
        continue
      }
      add(...prose(lines.join('\n')))
      lines = []
      const isTopLevel = open[1]!.length <= 3
      const kind = !isTopLevel ? null : /^(typst|typ)$/i.test(open[3]!) ? 'typst' : /^math$/i.test(open[3]!) ? 'latex' : null
      fence = { mark: open[2]!, opening: line, kind }
      continue
    }
    const close = /^\s*(`{3,}|~{3,})\s*$/.exec(line)
    if (!close?.[1]!.startsWith(fence.mark)) {
      lines.push(line)
      continue
    }
    const body = lines.join('\n')
    if (fence.kind && body.trim()) add({ kind: fence.kind, text: body })
    else add({ kind: 'md', text: [fence.opening, ...lines, line].join('\n') })
    lines = []
    fence = null
  }
  // Still streaming: the open block shows as code until it closes.
  if (fence) add({ kind: 'md', text: [fence.opening, ...lines].join('\n') })
  else add(...prose(lines.join('\n')))
  return pieces
}
