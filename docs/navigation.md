# Navigation and search

`extensions/navigation.ts` adds a vim-style reading mode to Pi's fullscreen TUI. It uses Pi's
existing viewport and search engine, so scrollback highlights and rendering stay native.

| Key | Action |
|---|---|
| Alt+V | Toggle navigation mode (`nav` in the footer) |
| j / k | Scroll down / up one line |
| Ctrl+D / Ctrl+U | Scroll down / up half a page |
| Ctrl+F / Ctrl+B | Scroll down / up one page |
| gg / G | Jump to the beginning / end |
| / | Search the rendered transcript (case-insensitive substring match) |
| Enter | Accept the search query and keep its highlights |
| n / N | Select the next / previous match |
| Alt+/ | Open transcript search directly |
| Esc | Clear search and return to typing |

The navigation indicator and query in the footer are lowercase (`nav`, `search needle`). Drafts
are not modified while navigation is active; pressing Esc returns to the editor with the draft
intact. Search needs fullscreen mode, which is Pi's default.

## Session picker search

The session picker (`Alt+S`, **sessions N** in the footer, `/sessions`, `/switch`) uses Pi's
`fuzzyFilter`. Type to filter the live sessions or saved history; Backspace edits the filter,
Enter selects, and Tab switches between **sessions** and **history**. Ctrl+R renames a saved
history entry. The header is lowercase and includes counts: `sessions N  history N  close`.

## Test

```bash
python3 test/reading.py
```
