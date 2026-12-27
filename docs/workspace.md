# Workspace

The workspace is the folder a session works in. `extensions/workspace.ts`:

- The TUI starts with the note `Workspace: ~/project`.
- When a session starts, the terminal title shows the full path: `π - ~/project`.
- `/workspace` shows the workspace. In the command window, type `/workspace ` to see directories. Tab completes a directory, including paths with spaces.
- `/workspace <path>` moves the session to another folder, with its conversation. A session without messages starts there with the message `Working in <path>.`

## Test

```bash
python3 test/workspace.py
```
