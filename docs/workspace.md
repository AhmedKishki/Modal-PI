# Workspace

The workspace is the folder a session works in. `extensions/workspace.ts`:

- Each session starts with the note `Workspace: ~/project. Change it with /workspace <path>.`
- When a session starts, the terminal title shows the full path, in pi's title format: `π - ~/project`, or `π - <session name> - ~/project`.
- `/workspace` shows the workspace.
- `/workspace <path>` moves the session to another folder, given from the current one or from `~`. pi copies the conversation there and continues in it. A session without messages starts in the new folder with the message `Working in <path>.`

## Test

```bash
python3 test/workspace.py
```
