# pi-loadout

My setup for the [pi](https://pi.dev) coding agent, kept as one pi package so every machine runs the same one.

## Contents

- `extensions/personality.ts`: personalities, that is rules of conduct added to pi's system prompt. `pi` is the default and adds nothing; `/personality abas` sets abas. Design: `docs/personality.md`.
- `personalities/`: one Markdown file per personality. To add one, create `personalities/<name>.md` with its rules; `/personality <name>` then sets it.

## Install

Clone the repository to `~/pi-loadout`, then:

```bash
pi install ~/pi-loadout
```

## Test

Run from the repository root:

```bash
python3 test/personality.py
```

The test runs pi in print mode against a model address where nothing listens, so it needs no model or API key.
