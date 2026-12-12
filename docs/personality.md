# Personality

A personality is a set of rules of conduct added to the end of pi's system prompt.

- `/personality` shows the active personality and the available ones.
- `/personality <name>` sets one. In a session with messages, it starts a new session.
- `pi` is the default: pi's own prompt with nothing added.
- Each personality is a file, `personalities/<name>.md`, read when a session starts.
- Resuming a session restores its personality.

The added section:

```text
<personality>
Your personality is abas.

<rules from personalities/abas.md>
</personality>
```

Personalities:

- `abas`: minimal, direct, KISS.

## Test

```bash
python3 test/personality.py
```
