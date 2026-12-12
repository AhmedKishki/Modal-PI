# pi-loadout

My setup for the [pi](https://pi.dev) coding agent, as one pi package so every machine runs the same one.

- Personalities: rules of conduct added to pi's system prompt, set with `/personality <name>`.
- Web: `web_search` and `web_fetch` tools.
- Subagent: the `subagent` tool hands a task to an agent with its own context and tools. The `web` agent searches and reads the web.
- Prompt templates: `/commit` and `/review`.
- Resources: caps on pi's CPU, memory and processes, a footer with free RAM, CPU and VRAM, and `/quit-all`.
- Workspace: the session's folder in the terminal title and a start note; `/workspace <path>` moves the session to another folder.

Documentation is in `docs/`.

## Install

Clone the repository to `~/pi-loadout`, then:

```bash
cd ~/pi-loadout
npm install --omit=dev --legacy-peer-deps
pi install ~/pi-loadout
```

pi starts every session with `read`, `bash`, `edit` and `write`. To add `grep`, `find` and `ls`, put this in `~/.pi/agent/settings.json`:

```json
"defaultTools": ["+grep", "+find", "+ls"]
```

For the caps, link the slice and add the `pi` function to `~/.bashrc`:

```bash
systemctl --user link ~/pi-loadout/systemd/pi.slice
pi() { systemd-run --user --scope --quiet --slice=pi.slice nice -n 19 pi "$@"; }
```

`web_search` needs [uv](https://docs.astral.sh/uv/).
