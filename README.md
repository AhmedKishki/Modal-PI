# pi-loadout

My setup for the [pi](https://pi.dev) coding agent, as one pi package.

- Personalities: rules of conduct added to pi's system prompt, set with `/personality <name>`.
- Web: `web_search` and `web_fetch` tools.
- Subagent: `subagent` hands a task to an agent (`web`, `worker`) with its own context and tools.
- Prompt templates: `/commit` and `/review`.
- Resources: caps on pi's CPU, memory and processes, the llama.cpp router inside them, a footer with free RAM, CPU and VRAM, and `/quit-all`.
- Workspace: the session's folder in the terminal title; `/workspace <path>` moves the session.
- Ebook reader, a work in progress: `ebook_reader` searches and reads a PDF, EPUB or Markdown book with [ebook-hero](https://github.com/AhmedKishki/ebook-hero).

Documentation is in `docs/`.

## Install

Clone the repository, then run in it:

```bash
./install.sh
```

It installs [uv](https://docs.astral.sh/uv/), [llama.cpp](https://llama.app), Rust and ebook-hero when they are missing, the npm packages and the pi package, turns on `grep`, `find` and `ls`, links `systemd/pi.slice`, starts the llama.cpp router and adds the `pi` function to `~/.bashrc`. Running it again changes nothing.

It needs pi, npm, curl and systemd.
