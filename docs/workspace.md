# Workspace

The workspace is the folder a session works in. `extensions/workspace.ts`:

- Each session starts with the note `Workspace: ~/project. Change it with /workspace <path>.`
- When a session starts, the terminal title shows the full path: `π - ~/project`.
- `/workspace` shows the workspace.
- `/workspace <path>` moves the session to another folder, with its conversation. A session without messages starts there with the message `Working in <path>.`

## Test

```bash
python3 test/workspace.py
```
