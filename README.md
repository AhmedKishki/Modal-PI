# pi-loadout

My setup for the [pi](https://pi.dev) coding agent, as one pi package.

In fullscreen, **normal** mode is the command window: navigate the transcript, use `/` commands with Pi's autocomplete suggestions, or run Bash with `!`. Press **i** for the **insert** prompt window, and **Esc** to return to normal. Each window keeps its own draft and cursor, and shows its mode in the bottom-right corner.

- [Human-agent contract](contract/human-agent-contract.md): the human leads, the agent automates agreed repetitions and teaches complex tasks through KISS and FISH. Pi loads `~/.pi/agent/human-agent-contract.md` into the `<contract>` section before each run, including subagent runs. `/contract` shows the path and whether Pi can load it.
- Personalities: rules of conduct added to pi's system prompt, set with `/personality <name>`.
- Web: `web_search` finds sources; `web_fetch` reads web pages and PDFs.
- Subagent: `subagent` hands a task to an agent (`web`, `worker`) with its own context and tools. Ctrl+O shows live activity.
- [Prompt templates](docs/prompts.md): `/commit` and `/review` from normal mode or the ordinary CLI.
- Resources: caps on pi's CPU, memory and processes, the llama.cpp router inside them, a lower-case footer with the session count, free ram/cpu/vram, and `/quit-all`.
- Workspace: the session's folder in the terminal title; `/workspace <path>` moves the session.
- [Live sessions](docs/live.md): run `pi` to start or reattach. Click **sessions N** or press Alt+S for the lower-case sessions/history menu with fuzzy filtering. `/attach name` switches sessions, `/live-new` starts another and `/detach` returns to the shell. Alt+J/K cycle, Alt+H toggles between the last two.
- [Normal and insert modes](docs/navigation.md): `/model`, `/sessions` and other slash commands run in normal mode; `!` runs Bash without sharing output with the model; `?` searches the transcript. Move with arrows or hjkl. Select with Shift+arrows or `v`, then copy with `y`. Alt+V toggles modes.
- PDF reader: `pdf_reader` reads local PDFs as page-numbered text with Poppler.
- Ebook reader: [ebook-hero](https://github.com/AhmedKishki/ebook-hero) is a work in progress, to be integrated later.

Documentation is in `docs/`.

## Install

Clone the repository, then run in it:

```bash
./install.sh
```

It installs [uv](https://docs.astral.sh/uv/) and [llama.cpp](https://llama.app) when they are missing, the npm packages and the pi package, turns on `grep`, `find` and `ls`, links `systemd/pi.slice`, starts the llama.cpp router, and adds the `pi` function to `~/.bashrc`.

The installer never overwrites `~/.pi/agent/human-agent-contract.md`. If it is missing, the installer copies `contract.md` or `AI_HUMAN_AGREEMENT.md` from the same directory, in that order, before falling back to the bundled contract. If you keep older terms, compare them with the bundled contract for the KISS and FISH guidance.

It needs pi, npm, curl, systemd, Python 3 with curses and [shpool](https://github.com/shell-pool/shpool) (tested with 0.11.8). PDF reading in `pdf_reader` and `web_fetch` needs `poppler-utils`.

After installation, open a new Bash terminal or run `source ~/.bashrc`. The shell function only intercepts bare interactive `pi`. Use `command pi` to bypass it.

## TODO

- [ ] Add request–response messaging between live Pi sessions so one session can send a task to another and receive its answer without sharing the full conversation.
