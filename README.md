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

Every `typst` block can be compiled after a preamble of yours, so your own functions, theorem styles and packages work in the chat. The copy button still copies the block alone, so you can paste it into a document that has the same preamble.

Choose the folder in the mod's **Preamble folder** setting. The mod uses the first of these that it finds there:

1. `preamble.typ`, whose text goes before each block.
2. `lib.typ`, imported as `#import "/lib.typ": *`. This lets you choose a Typst package's folder as it is.

The default folder is `~/.claude/typst`. In a block and in the preamble, `/` is the folder you chose. For example, this `preamble.typ` loads a package from a `mystyle` subfolder and applies its theme:

```typ
#import "/mystyle/lib.typ": *
#show: theme
```

The preamble does not apply to LaTeX math.

## Limits

- Desktop app only. A terminal shows the source.
- Typst is drawn in code blocks, not in the line.
- LaTeX in tables and quotes stays as source, and so does what mitex does not support, such as TikZ and `\ce`.
- A block can produce one page.
- The app limits the size of one message's drawings. Past that, about 30 typical formulas, the rest stay as source.

## What it runs

Each drawing runs your own `typst compile`, limited to 10 seconds. Replies can be shaped by text Claude reads, so blocks are treated as untrusted: they can read only your preamble folder, or an empty folder if you have no preamble. Keep nothing private in it. Typst downloads `@preview` packages on first use.

The mod also adds a short note to Claude's system prompt, saying what is drawn. The note includes your preamble.

## Develop

```sh
claude plugin validate .
claude plugin test .
```
