# Typst and LaTeX for Claude Code

A Claude Code mod that draws math in the Code tab of the Claude desktop app:

- LaTeX math in replies: `$...$` and `\(...\)` in the line, and `$$...$$`, `\[...\]`, `align`-style environments and `math` code blocks on their own.
- `typst` code blocks, drawn as typeset Typst.
- A button under each block that copies its exact source.
- Your own messages: the drawing appears under your bubble.

Typst does all the drawing. LaTeX math is translated by the [mitex](https://typst.app/universe/package/mitex) package, so no TeX install is needed.

## Install

You need [Typst](https://github.com/typst/typst#installation) on your computer, for example with `brew install typst`.

At the prompt of a terminal session:

```
/plugin install typst --marketplace philosolog/claude-typst
```

From a shell:

```sh
claude plugin marketplace add philosolog/claude-typst
claude plugin install typst@claude-typst
```

In the desktop app, click + next to the prompt box, then Plugins, Add marketplace with `philosolog/claude-typst`, then Add plugin.

## Use your own preamble

Put a preamble in `~/.claude/typst/preamble.typ`. Every `typst` block is compiled after it, while the copy button still copies the block alone, so you can paste it into a document that has the same preamble.

In the preamble, `/` is `~/.claude/typst`. To use a package you keep elsewhere, link it into that folder:

```sh
mkdir -p ~/.claude/typst
ln -s ~/path/to/my-preamble ~/.claude/typst/preamble
```

```typ
#import "/preamble/lib.typ": *
```

The preamble does not apply to LaTeX math.

## Limits

- Desktop app only. A terminal shows the source.
- Typst is drawn in code blocks, not in the line.
- LaTeX in tables and quotes stays as source, and so does what mitex does not support, such as TikZ and `\ce`.
- A block can produce one page.
- The app limits the size of one message's drawings. Past that, about 30 typical formulas, the rest stay as source.

## What it runs

Each drawing runs your own `typst compile`, limited to 10 seconds. Replies can be shaped by text Claude reads, so blocks are treated as untrusted: they can read only `~/.claude/typst`, or an empty folder if you have no preamble. Keep nothing private there. Typst downloads `@preview` packages on first use.

The mod also adds a short note to Claude's system prompt, saying what is drawn. The note includes your preamble.

## Develop

```sh
claude plugin validate .
claude plugin test .
```
