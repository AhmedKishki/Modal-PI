# pi-loadout

A modal interface for the [Pi coding agent](https://pi.dev) in fullscreen.

- **Normal** (default, `Esc`): Navigate and run commands.
- **Insert** (`i`): Write prompts. `/` and `!` are literal.

Each mode retains its draft and cursor.

## [Normal mode](docs/navigation.md)

Key | Action
--- | ---
Arrows or `hjkl` | Navigate transcript
`?` | Search transcript
`/files` | Browse workspace files without changing directories
`/diff` | Read staged, unstaged and untracked changes
`/` | List commands
↑/↓ | Highlight command
`Tab` | Complete highlighted command
`Enter` | Run highlighted command
`!<command>` | Run Bash. Neither command nor output reaches the model.
`/help` | List commands and shortcuts

### Copy into a prompt

1. `Shift+Arrows` or `v` then arrows: highlight text.
2. `y`: copy.
3. `i`: enter insert mode.
4. `Ctrl+Shift+V`: paste (Ptyxis).

## [Sessions](docs/live.md)

Command | Action
--- | ---
`pi` | Start or resume a live session
`Alt+N` | Start another session
`Alt+S` | Find and switch live sessions
`/attach <name>` | Switch by name
`Alt+S`, `Tab` | Browse history. `Enter` replaces the current conversation with the selected one.
[`/workspace`](docs/workspace.md) | Show working directory
`/workspace <path>` | Move conversation to `<path>`
`/detach` | Leave Pi running
`/quit` | End this session
`/quit-all` | Stop everything in `pi.slice`, including the llama.cpp router

## Agent tools and settings

Command or tool | Action
--- | ---
[`/contract`](contract/human-agent-contract.md) | Show contract path and status
[`/personality <name>`](docs/personality.md) | Set Pi's response style
[`/review`](docs/prompts.md) | Review uncommitted changes
`/commit` | Draft a message for staged changes. Await approval.
[`subagent`](docs/subagent.md) | Delegate research to `web`, other tasks to `worker`
`Ctrl+O` | Show subagent activity
[`web_search`](docs/web.md) | Find sources
`web_fetch` | Read web pages and online PDFs
[`pdf_reader`](docs/pdf-reader.md) | Extract text from local PDFs by page

## [Resources](docs/resources.md)

- Click the workspace name or `diff +N -N` in the footer to inspect files or changes while Pi works.
- The footer also shows sessions, free VRAM (NVIDIA), model, thinking level and context usage.
- `pi.slice`: low CPU priority, memory and task limits.

## Install

- Requires Linux, systemd user services, Bash, Pi, npm, curl, Python 3 with curses and [shpool](https://github.com/shell-pool/shpool) (tested: 0.11.8).
- PDFs require `poppler-utils`.

```bash
git clone https://github.com/AhmedKishki/pi-loadout.git
cd pi-loadout
./install.sh
source ~/.bashrc
```

[`install.sh`](install.sh):

- Installs pi-loadout and its npm dependencies.
- Installs [uv](https://docs.astral.sh/uv/) and [llama.cpp](https://llama.app) if missing.
- Enables `grep`, `find` and `ls`.
- Links `pi.slice`.
- Starts the llama.cpp router.
- Adds a `pi` launcher to `~/.bashrc`. Arguments or `command pi` bypass it.

### Approval rules for Pi and subagents

The installer never overwrites `~/.pi/agent/human-agent-contract.md`. If the file is missing, the installer copies the first available source:

1. `~/.pi/agent/contract.md`
2. `~/.pi/agent/AI_HUMAN_AGREEMENT.md`
3. The bundled contract

## TODO

- [ ] Exchange tasks and replies between live sessions without sharing full conversations.
