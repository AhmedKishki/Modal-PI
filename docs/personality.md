# Personality

A personality is a set of rules of conduct added to the end of pi's system prompt. pi builds the rest of the prompt as usual.

## Use

- `/personality` shows the active personality and the available ones.
- `/personality <name>` sets one. Names autocomplete.
- `pi` is the default: pi's own prompt with nothing added.
- The footer shows the active personality.

## How it works

- Each personality is one file, `personalities/<name>.md`, holding its rules. Adding a file adds a personality.
- The extension adds this section to the end of the system prompt:

  ```text
  <personality>
  Your personality is abas.

  <rules from personalities/abas.md>
  </personality>
  ```

- In a session that already has messages, `/personality <name>` starts a new session with that personality; the old session stays saved as it was.
- The session file stores the personality, and resuming the session (`pi -c`, `/resume`) restores it.
- The personality file is read when a session starts.

## Personalities

- `abas`: minimal, direct, KISS.

## Test

```bash
python3 test/personality.py
```

The test runs pi against a model address where nothing listens, so it needs no model or key.
