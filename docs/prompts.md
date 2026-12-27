# Prompt templates

Each file in `prompts/` is a Pi prompt template. Use these with the ordinary CLI, for example `pi -p '/review correctness'`, or from normal mode in fullscreen, for example `/review correctness`. Insert mode sends slash-prefixed text literally to the agent.

- `/commit [hint]`: writes a commit message for the staged changes and waits for your approval before committing.
- `/review [focus]`: reviews all uncommitted changes, for correctness unless you name a focus, and lists each issue with file and line. It changes nothing.

## Test

```bash
python3 test/prompts.py
```
