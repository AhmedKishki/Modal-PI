# Live Pi sessions

Run `pi` in a project directory. With no live sessions, it starts one. Otherwise, use ↑/↓ and Enter to reattach or choose **+ new session**. Esc returns to the shell. A session marked **attached** is in another terminal; detach there first. The footer shows **sessions N**; the active window shows `normal` or `insert` in its bottom-right corner. `i` enters the insert prompt window; Esc returns to the normal command window. Each live session retains its own mode and drafts.

| Key or command | Action |
|---|---|
| Alt+J / Alt+K or `/next` / `/prev` | Next / previous available session in creation order, wrapping at either end |
| Alt+H | Toggle between the last two sessions in this terminal connection |
| Alt+S or `/sessions` | Open the same panel as clicking **sessions N** in the fullscreen footer |
| `/attach name` | Tab completes available session names. Duplicate or unnamed sessions complete to their ID. |
| Alt+N or `/live-new` | Start an independent Pi in the current workspace, including after `/workspace` |
| `/name review` | Give the conversation a recognizable name |
| `/detach` | Return to Bash without ending the session |
| `/quit` | Quit just this Pi |

The footer and picker count the same sessions, including the current one. The count refreshes every five seconds and when you open the picker. Only shpool determines which managed sessions are live. Standalone Pi shows **sessions 1** with the current session and saved history, but no new-session or detach actions.

The picker opens on the current session. Click a session or use ↑/↓ and Enter to switch immediately. `/switch` and `/processes` also open this panel. The picker is lowercase and shows a snapshot: **working** means the agent is running, **waiting** means an extension dialog needs input and **idle** means the run settled. Type to fuzzy-filter the list; Backspace edits the filter. Other terminals' sessions are skipped by Alt+J/K.

**Tab** opens saved **history**. Enter resumes a saved conversation when idle; Ctrl+R renames it. Use **sessions** for a conversation that's already open. Switching live sessions preserves running tools and drafts. **history** and `/resume` replace the conversation instead. `/live-new` creates a separate live session, unlike Pi's built-in `/new`. Sessions in the same directory share files, so avoid simultaneous edits to the same file.

For keyboard scrolling and search in the transcript, see [navigation](navigation.md). Run `/help` for a concise manual of all pi-loadout features.

## Setup

`install.sh` sources `live/pi.bash` from `~/.bashrc`. Open a new Bash terminal or run `source ~/.bashrc`. When idle, use `/reload` in normal mode. Only bare interactive `pi` uses the launcher. Arguments, pipes and `command pi` go to the normal Pi executable.

The launcher `pi-live` needs Linux with user systemd, Python 3 with curses and shpool 0.11.8 (on `PATH` or in `~/.cargo/bin`). It automatically starts a private daemon using `live/shpool.toml` and `vterm`. The socket and picker state live under `$XDG_RUNTIME_DIR/pi-loadout`. Normal `shpool list` uses another socket. Sessions survive terminal disconnection, not reboot or daemon failure.

Each managed Pi runs at nice 19 in [pi.slice](resources.md). `/quit-all` asks for confirmation in the TUI (default: cancel) before stopping the whole slice, including unrelated work and the llama.cpp service if running there. Shpool forwards only the variables in its config plus its defaults. Use Pi's saved login rather than relying on an API key exported in the launching shell.

## Tests

Run `python3 test/install.py`, `python3 test/live.py` and `python3 test/reading.py` from the checkout. The live test uses `pexpect`, real terminals, a private shpool daemon, a temporary home and an offline scripted model. It also checks that Bash accepts input and stays quiet after detach.

## TODO

- [ ] Exchange tasks and replies between live sessions without sharing full conversations.
