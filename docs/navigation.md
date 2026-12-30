# Normal and insert modes

The fullscreen editor has two windows, each with its own draft and cursor position.

- **normal** is the command window, and a session starts in it. Use it to move through the transcript, search, copy, and run Pi slash commands and `!` shell commands.
- **insert** is the prompt window. Press `i` in normal mode to type a prompt. Enter sends the prompt, Shift+Enter adds a newline and Alt+Enter queues a follow-up. Esc returns to normal mode and keeps the draft.

Alt+V toggles the two modes. The active window shows its mode (`normal` or `insert`) in the bottom-right corner of its border. Click the workspace name or diff totals in the [footer](resources.md#footer) to inspect files or changes.

## Selecting text in insert mode

The keys are the usual desktop ones, not Vim's. Write a long prompt in a text editor and give the agent the file's path.

| Key | Action |
|---|---|
| Shift+arrows | Select by character or by row |
| Ctrl+Shift+← / → | Select by word |
| Shift+Home / Shift+End | Select to the beginning / end of the line |
| Ctrl+A | Select the whole prompt |
| Ctrl+C / Ctrl+X | Copy / cut the selection. With nothing selected, clear the prompt / copy the last reply. |
| Ctrl+V | Paste, replacing the selection |
| Backspace / Delete | Delete the selection |
| ← / → | Move to the beginning / end of the selection |

Typing replaces the selection.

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
| `^` | Move to the first non-blank character |
| `w` / `b` / `e` | Next word start / previous word start / word end. Punctuation forms its own words: `std`, `::`, `cout`. |
| `f` / `F` then a character | Find that character forwards / backwards on this line |
| `t` / `T` then a character | Move forwards / backwards on this line, stopping one character short of that character |
| `;` / `,` | Repeat the last character search in the same / opposite direction |
| `{` / `}` | Jump to your previous / next prompt |
| Ctrl+D / Ctrl+U | Scroll down / up half a page |
| Ctrl+F / Ctrl+B or PageDown / PageUp | Scroll down / up one page |
| gg / G | Jump to the first / last line (Ctrl+End also reaches the last line) |
| Shift+arrows | Extend a selection |
| Shift+Home / Shift+End | Select to the beginning / end of the line |
| `v` / `V` | Select characters / whole rendered lines. Move to extend the selection. Press the other key to switch, or the same key to cancel. |
| `o` | Swap the moving and fixed ends of a visual selection |
| `y` | Copy the selection |
| `yy` / `yw` | With nothing selected, copy the rendered line / from the cursor to the end of the word |
| `yi"` / `yi(` | With nothing selected, copy the text inside the double quotes / parentheses around the cursor, on one rendered line |
| Esc | Cancel an unfinished key sequence, otherwise clear selection and search highlights |

After you send a prompt, the cursor goes to the first line of the reply. Before the reply arrives, the cursor waits on the last line, and moving it cancels the jump. A queued prompt that the agent receives while you are in normal mode does not move the cursor. Without a new prompt, the cursor keeps its place when you switch modes.

While the cursor is on the last line and nothing is selected, the view follows new output. Move up one line to stop following, and press `G` to resume.

The cursor keeps its column when it passes shorter lines.

### Copy into a prompt

1. Select with `v` or `V` and copy with `y`, or copy one line with `yy`.
2. Press `i` to return to your draft.
3. Paste with Ctrl+V.

## Search

Press `?` or Alt+/ in normal mode. Search is fuzzy and ignores case: `ndle` matches `needle`. Search matches one rendered line at a time. Literal matches come first. Use ↑/↓ to preview, Enter to jump, Esc to cancel, and `n` / `N` to cycle after jumping.

The session picker (Alt+S or click **sessions N**) uses Pi's `fuzzyFilter`. Type to filter, Backspace to edit, Enter to select and Tab to switch between **sessions** and **history**. Ctrl+R renames a saved session.

## Test

```bash
python3 test/reading.py
python3 test/live.py
```
