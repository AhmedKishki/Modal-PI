# pi-loadout

My setup for the [pi](https://pi.dev) coding agent, as one pi package so every machine runs the same one.

- Personalities: rules of conduct added to pi's system prompt, set with `/personality <name>`.
- Web: `web_search` and `web_fetch` tools.

Documentation is in `docs/`.

## Install

Clone the repository to `~/pi-loadout`, then:

```bash
cd ~/pi-loadout
npm install --omit=dev --legacy-peer-deps
pi install ~/pi-loadout
```

`web_search` needs [uv](https://docs.astral.sh/uv/).
