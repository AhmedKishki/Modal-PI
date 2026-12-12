# pi-loadout

My setup for the [pi](https://pi.dev) coding agent, as one pi package.

- Personalities: rules of conduct added to pi's system prompt, set with `/personality <name>`.
- Web: `web_search` and `web_fetch` tools.
- Subagent: `subagent` hands a task to an agent (`web`, `worker`) with its own context and tools.
- Prompt templates: `/commit` and `/review`.
- Resources: caps on pi's CPU, memory and processes, a footer with free RAM, CPU and VRAM, and `/quit-all`.
- Workspace: the session's folder in the terminal title; `/workspace <path>` moves the session.

Documentation is in `docs/`.

## Install

Clone the repository to `~/pi-loadout`, then:

```bash
cd ~/pi-loadout
npm install --omit=dev --legacy-peer-deps
pi install ~/pi-loadout
```

To turn on `grep`, `find` and `ls` as well, add this to `~/.pi/agent/settings.json`:

```json
"defaultTools": ["+grep", "+find", "+ls"]
```

For the caps, link the slice and add the `pi` function to `~/.bashrc`:

```bash
systemctl --user link ~/pi-loadout/systemd/pi.slice
pi() { systemd-run --user --scope --quiet --slice=pi.slice nice -n 19 pi "$@"; }
```

`web_search` needs [uv](https://docs.astral.sh/uv/).
