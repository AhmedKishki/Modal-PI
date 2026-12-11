# Personality extension

## Intent

pi runs under one of several personalities. A personality is a set of rules of conduct added to pi's system prompt. Personalities apply in every project and come with this loadout, so every machine has the same ones.

## Decisions

- A personality is a strict addition to pi's built-in system prompt. pi still builds its whole prompt itself: opening line, tool list, rules, docs, AGENTS.md files, skills, model and working folder. The personality adds one section at the end:

  ```text
  <personality>
  Your personality is abas.
  ...rules from personalities/abas.md...
  </personality>
  ```

- `pi` is the default personality. It is pi's built-in prompt with nothing added, so it has no file.
- Every other personality is one Markdown file, `personalities/<name>.md`, holding only its rules. The file name is the personality's name. Adding a personality means adding a file; no code changes.
- `/personality <name>` sets the personality. In a session with no messages yet it applies to that session. In a session with messages it starts a new session set to `<name>`; the old session stays saved and unchanged. A session's personality never changes after its first message.
- The session file records the personality, so resuming a session (`pi -c`, `/resume`) restores it.
- `/personality` without a name shows the active personality and the available names. Names autocomplete after `/personality`.
- The footer shows the active personality.
- A personality file is read when the session starts. Edits to it apply to the next new or resumed session.
- An unknown name gives an error message and changes nothing.

## Approaches considered

| Approach | Verdict |
| --- | --- |
| Personality added on top of pi's prompt, with its name in the added section | Chosen. Keeps pi's tool hints and rules, which pi builds from the enabled tools. |
| Personality replaces pi's opening line and drops pi's tool list and rules | Rejected: loses pi's tool hints. |
| Each personality file holds a copy of pi's prompt | Rejected: the copy goes stale when tools are enabled or pi updates its wording. |
| One extension per personality | Rejected: one extension with one Markdown file per personality needs no code per personality. |

## Not in this version

- Changing the personality inside a running session.
- Per-project personalities.
- A model, thinking level or tool set per personality.

## Layout

```text
pi-loadout/
├── package.json              pi package manifest
├── extensions/personality.ts
├── personalities/abas.md
├── test/personality.py       end-to-end test, needs no model
└── docs/personality.md       this file
```

Installed with `pi install ~/pi-loadout`. Other machines install it from GitHub with `pi install git:github.com/<user>/pi-loadout`.
