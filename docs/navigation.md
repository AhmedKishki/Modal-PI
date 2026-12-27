# Navigation and search

`extensions/navigation.ts` adds two modes to Pi's fullscreen TUI: **prompt** (the default) and
**navigate**. The mode is always shown on the left side of the footer:

```text
prompt · sessions 1 · ram ... · cpu ... · model · off · ctx ...
navigate · sessions 1 · ...
```

| Key or command | Action |
|---|---|
| Alt+V | Toggle prompt / navigate mode |
| prompt mode arrows | Move the editor cursor as usual |
| ↑ / ↓ or k / j | Move one rendered line up / down, scrolling at the edge |
| ← / → or h / l | Move one character left / right |
| Home / End or 0 / $ | Move to the first / last character of the line |
| Ctrl+D / Ctrl+U | Scroll down / up half a page |
| Ctrl+F / Ctrl+B or PageDown / PageUp | Scroll down / up one page |
| gg / G | Jump to the beginning / end |
| / in navigate, Alt+/ in either mode | Open the search pop-up |
| ↑ / ↓ in search | Choose a result without moving the transcript |
| Enter in search | Jump to the highlighted result |
| n / N after a jump | Jump to the next / previous result |
| Esc | Return to prompt mode and clear search |

The transcript cursor remembers its column across short lines. Alt+V returns to the draft at
its original insertion point; switch back to resume reading. Moving the cursor does not select text.

Search matches one rendered line at a time, ignoring case. For example, `ndle` matches `needle`.
Literal matches come first. The pop-up shows a count and a preview for each matching line.
Esc cancels without jumping and returns to the prompt. The footer shows the mode, not the query.

## Session picker search

The session picker (`Alt+S`, **sessions N** in the footer, `/sessions`, `/switch`) uses Pi's
`fuzzyFilter`. Type to filter the live sessions or saved history; Backspace edits the filter,
Enter selects, and Tab switches between **sessions** and **history**. Ctrl+R renames a saved
history entry. The header is lowercase and includes counts: `sessions N  history N  close`.

## Help

Run `/help` for a concise lower-case manual of all pi-loadout features. In the fullscreen overlay,
↑/↓ or PageUp/PageDown scroll, and Esc or Enter closes it.

## Test

```bash
python3 test/reading.py
python3 test/help.py
```
