# Prompt templates

Each file in `prompts/` is a slash command. pi puts the arguments into the template and sends the result as your message.

- `/commit [hint]`: writes a commit message for the staged changes, one subject line and a short body only if needed, then waits for your approval before committing.
- `/review [focus]`: reviews the uncommitted changes, staged and new files included, focusing on correctness unless you name a focus, and lists each issue with file and line. It changes nothing.

## Test

```bash
python3 test/prompts.py
```

The test runs each command with a scripted model and checks the message pi sends.
