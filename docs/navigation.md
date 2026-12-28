# Normal and insert modes

The fullscreen editor has two windows, each with its own draft and cursor position.

- **normal** is the command window. It starts active. It handles transcript navigation, search, Pi slash commands, and `!` shell commands.
- **insert** is the prompt window. Press `i` from normal to type a prompt for the agent. Enter sends it. Shift+Enter adds a newline; Alt+Enter queues a follow-up. Press `Esc` to return to normal without losing the draft.

Alt+V toggles the two modes. The active window shows its mode (`normal` or `insert`) in the bottom-right corner of its border. Click the workspace name or diff totals in the [footer](resources.md#footer) to inspect files or changes.

## Normal commands

A fresh session shows the mode keys in the empty command window until the first keypress. Use `/help` for the full list.

- `/` or `!` starts a fresh command. One Esc closes suggestions and returns to navigation, keeping the draft. To get the unfinished command back, press `/` or `!` and then ↑. ↑/↓ browse command history when the menu is closed.
- Typing `/` shows Pi's suggestions. **local** means a Pi control or extension command; **agent** means a prompt template or skill. `/attach` suggests session names and `/workspace` suggests directories.
- Use ↑/↓ to choose a command. **Enter runs the highlighted command**; Tab completes it without running it. For example, type `/mod` and press Enter with `model` highlighted to open the model picker. An unknown command gives an error. For arguments and paths, use Tab to complete before pressing Enter.

| Input | Action |
|---|---|
| `/help` | Show the manual. Scroll with arrows or PageUp/PageDown. |
| `/model` | Select a model |
| `/sessions` | Pick a live session or saved conversation. See [live sessions](live.md). |
| `/attach review` / `/detach` | Switch to the session named `review` / leave this one running |
| `/live-new` / `/next` / `/prev` | Start a live session / switch forward / switch back |
| `/quit` | Quit the current Pi |
| `/workspace [path]` | Show or move the workspace |
| `/files` | Browse workspace files without changing directories |
| `/diff` | Read staged, unstaged and untracked changes |
| `!git status` | Run Bash in the workspace. Pi displays output without adding it to model context. |

Unknown commands stay local and never become prompts. Slash commands that control Pi are usable only in normal mode; insert mode sends slash text literally to the agent. Each `!` runs a separate shell command, not a persistent terminal.

## Reading and selection

| Key | Action |
|---|---|
| ↑ / ↓ or k / j | Move one rendered line up / down, scrolling at the edge |
| ← / → or h / l | Move one character left / right |
| Home / End or 0 / $ | Move to the first / last character of the line |
| Ctrl+D / Ctrl+U | Scroll down / up half a page |
| Ctrl+F / Ctrl+B or PageDown / PageUp | Scroll down / up one page |
| gg / G | Jump to the first / last line (Ctrl+End also reaches the last line) |
| Shift+arrows | Extend a selection |
| Shift+Home / Shift+End | Select to the beginning / end of the line |
| v | Toggle visual selection; move to include text |
| y | Copy through Pi's clipboard and stay in normal mode |
| Esc | Clear selection and search highlights |

The cursor keeps its column when it passes shorter lines. While the cursor is on the last line, the view follows new output. Move up one line to keep your place. Selection pauses following, too. Press `G` with no selection to catch up.

### Copy into a prompt

1. `Shift+Arrows` or `v` then arrows: highlight text.
2. `y`: copy.
3. `i`: enter insert mode.
4. `Ctrl+Shift+V`: paste in the Ptyxis terminal.

## Search

Press `?` or Alt+/ in normal mode. Search is fuzzy and ignores case: `ndle` matches `needle`. Search matches one rendered line at a time. Literal matches come first. Use ↑/↓ to preview, Enter to jump, Esc to cancel, and `n` / `N` to cycle after jumping.

The session picker (Alt+S or click **sessions N**) uses Pi's `fuzzyFilter`. Type to filter, Backspace to edit, Enter to select and Tab to switch between **sessions** and **history**. Ctrl+R renames a saved session.

## Test

```bash
python3 test/reading.py
python3 test/help.py
python3 test/live.py
```
