# pi-loadout

My setup for the [pi](https://pi.dev) coding agent, as one pi package.

- Agreement: Pi loads `~/.pi/agent/AI_HUMAN_AGREEMENT.md` as a separate system-prompt section before each run, including subagent runs. Edit the file directly; `/agreement` shows the path and whether Pi can load it.
- Personalities: rules of conduct added to pi's system prompt, set with `/personality <name>`.
- Web: `web_search` finds sources; `web_fetch` reads web pages and PDFs.
- Subagent: `subagent` hands a task to an agent (`web`, `worker`) with its own context and tools. Ctrl+O shows live activity.
- Prompt templates: `/commit` and `/review`.
- Resources: caps on pi's CPU, memory and processes, the llama.cpp router inside them, a footer with free RAM, CPU and VRAM, and `/quit-all`.
- Workspace: the session's folder in the terminal title; `/workspace <path>` moves the session.
- Live switching: `/switch` opens the tmux picker inside Pi. `/processes` (or click the process count in fullscreen) opens a panel for live processes and saved sessions. See [Resources](docs/resources.md#process-panel).
- PDF reader: `pdf_reader` reads local PDFs as page-numbered text with Poppler.
- Ebook reader: [ebook-hero](https://github.com/AhmedKishki/ebook-hero) is a work in progress, to be integrated later.

Documentation is in `docs/`.

## Install

Clone the repository, then run in it:

```bash
./install.sh
```

It installs [uv](https://docs.astral.sh/uv/) and [llama.cpp](https://llama.app) when they are missing, the npm packages and the pi package, turns on `grep`, `find` and `ls`, links `systemd/pi.slice`, starts the llama.cpp router, adds the `pi` function to `~/.bashrc` and copies `agreement/AI_HUMAN_AGREEMENT.md` to `~/.pi/agent/` when that file is missing. Running it again changes nothing.

It needs pi, npm, curl and systemd; PDF reading in `pdf_reader` and `web_fetch` needs `poppler-utils`.
