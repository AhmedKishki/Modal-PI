# Live Pi sessions

Run `pi` in a project directory. With no live sessions, it starts one. Otherwise, use ↑/↓ and Enter to reattach or choose **+ new session**. Esc returns to the shell. A session marked **attached** is in another terminal; detach there first. The footer shows **sessions N**. Each live session retains its own mode and drafts; see [normal and insert modes](navigation.md).

| Key or command | Action |
|---|---|
| Alt+J / Alt+K or `/next` / `/prev` | Next / previous available session in creation order, wrapping at either end. Sessions attached in other terminals are skipped. |
| Alt+H | Toggle between the last two sessions in this terminal connection |
| Alt+S or `/sessions` | Open the session picker, as clicking **sessions N** in the fullscreen footer does |
| `/attach name` | Tab completes available session names. Duplicate or unnamed sessions complete to their ID. |
| Alt+N or `/live-new` | Start an independent Pi in the current workspace, including after `/workspace` |
| `/name review` | Give the conversation a recognizable name |
| `/detach` | Return to Bash without ending the session |
| `/quit` | Quit just this Pi |

The footer and picker count the same sessions, including the current one. The count refreshes every five seconds and when you open the picker. A session is live if shpool lists it. A status file left behind by a crash does not make a session live. Pi started without the launcher, for example with `command pi`, shows **sessions 1** with the current session and saved history, but no new-session or detach actions.

The picker opens on the current session. Click a session or use ↑/↓ and Enter to switch immediately. `/switch` and `/processes` also open this panel. Each row shows the session's state when the picker opened: **working** means the agent is running, **waiting** means an extension dialog needs input and **idle** means the run settled. Type to fuzzy-filter the list; Backspace edits the filter.

**Tab** opens saved **history**. Enter resumes a saved conversation when idle; Ctrl+R renames it. Use **sessions** for a conversation that's already open. Switching live sessions preserves running tools and drafts. **history** and `/resume` replace the conversation instead. `/live-new` creates a separate live session, unlike Pi's built-in `/new`. Sessions in the same directory share files, so avoid simultaneous edits to the same file.

Pi rings the terminal bell when a run settles or an extension dialog needs input. In foot, `urgent=yes` under `[bell]` marks the window as urgent. A detached session has no terminal to ring.

For keyboard scrolling and search in the transcript, see [navigation](navigation.md). Run `/help` for the keys and commands.

## Setup

`install.sh` sources `live/pi.bash` from `~/.bashrc`. Open a new Bash terminal or run `source ~/.bashrc`. When idle, use `/reload` in normal mode. Only bare interactive `pi` uses the launcher. `pi` with arguments or pipes runs the normal Pi executable in [pi.slice](resources.md) at nice 19. `command pi` runs the normal Pi executable outside the slice.

The launcher `pi-live` needs Linux with user systemd, Python 3 with curses and shpool 0.11.8 (on `PATH` or in `~/.cargo/bin`). It starts its own shpool daemon with `live/shpool.toml`. That file sets `vterm` as shpool's session restore engine. The socket and picker state live under `$XDG_RUNTIME_DIR/pi-loadout`. Normal `shpool list` uses another socket. Sessions survive terminal disconnection, not reboot or daemon failure.

Each managed Pi runs at nice 19 in [pi.slice](resources.md). `/quit-all` asks for confirmation in the TUI (default: cancel) before stopping the whole slice: every Pi session, the commands the sessions started and the llama.cpp service if the service runs in the slice. Shpool passes on only the variables in its config and its defaults, so an API key exported in your shell does not reach Pi. Use Pi's saved login.

## Tests

Run `python3 test/install.py`, `python3 test/live.py` and `python3 test/reading.py` from the checkout. The live test uses `pexpect`, real terminals, a private shpool daemon, a temporary home and an offline scripted model. It also checks that Bash accepts input and stays quiet after detach.

## TODO

- [ ] Exchange tasks and replies between live sessions without sharing full conversations.
