# Typst Chat Renderer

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
/plugin install typst-chat-renderer --marketplace philosolog/typst-chat-renderer
```

From a shell:

```sh
claude plugin marketplace add philosolog/typst-chat-renderer
claude plugin install typst-chat-renderer@typst-chat-renderer
```

In the desktop app, click + next to the prompt box, then Plugins, Add marketplace with `philosolog/typst-chat-renderer`, then Add plugin.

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

- Desktop app only, on macOS or Linux. A terminal shows the source.
- Typst is drawn in code blocks, not in the line.
- LaTeX in tables and quotes stays as source, and so does what mitex does not support, such as TikZ and `\ce`.
- A block can produce one page.
- The app limits the size of one message's drawings. Past that, about 30 typical formulas, the rest stay as source.

## What it runs

Each drawing runs your own `typst compile`, stopped when it uses more than 512 MB of memory or about 10 seconds. At most four run at once. Replies can be shaped by text Claude reads, so blocks are treated as untrusted: `typst` blocks can read only your preamble folder, or an empty folder if you have no preamble, and LaTeX can read no files of yours. Shortcuts (symlinks) in the preamble folder are followed. Links in a drawing are removed. Keep nothing private in that folder. Typst downloads `@preview` packages on first use.

The mod also adds a short note to Claude's system prompt, saying what is drawn. The note includes your preamble.

## Develop

```sh
claude plugin validate .
claude plugin test .
```

## License

[MIT](LICENSE)

This is an independent project. It is not made or endorsed by Typst or Anthropic.
