#!/bin/sh
# Installs the loadout from this folder: uv and llama.cpp when they are missing, its npm packages,
# the pi package, grep, find and ls in every session, the pi.slice caps, the llama.cpp router and
# the pi function in ~/.bashrc, and copies the contract when it is missing.
# Running it again changes nothing.
set -e
cd "$(dirname "$0")"

# The installers put uv and llama in ~/.local/bin. Cargo installs shpool in ~/.cargo/bin.
PATH="$HOME/.local/bin:$PATH"
python3 -c 'import curses'
if ! command -v shpool >/dev/null && [ ! -x "$HOME/.cargo/bin/shpool" ]; then
	printf '%s\n' 'Install shpool first: cargo install --locked shpool --version 0.11.8' >&2
	exit 1
fi
command -v uv >/dev/null || curl -LsSf https://astral.sh/uv/install.sh | sh
[ -x "$HOME/.local/bin/llama" ] || curl -LsSf https://llama.app/install.sh | sh

npm install --omit=dev --legacy-peer-deps
pi install "$PWD"

agent_dir=${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}
node -e '
const fs = require("fs");
const file = process.argv[1];
const settings = JSON.parse(fs.readFileSync(file, "utf8"));
const tools = settings.defaultTools ?? [];
settings.defaultTools = [...tools, ...["+grep", "+find", "+ls"].filter((tool) => !tools.includes(tool))];
fs.writeFileSync(file, JSON.stringify(settings, null, 2) + "\n");
' "$agent_dir/settings.json"

contract="$agent_dir/human-agent-contract.md"
if [ ! -e "$contract" ]; then
	# Preserve local terms when upgrading from either previous filename.
	source_file="$agent_dir/contract.md"
	[ -f "$source_file" ] || source_file="$agent_dir/AI_HUMAN_AGREEMENT.md"
	[ -f "$source_file" ] || source_file="$PWD/contract/human-agent-contract.md"
	cp "$source_file" "$contract"
fi

systemctl --user link "$PWD/systemd/pi.slice"
systemctl --user daemon-reload
systemctl --user enable --now "$PWD/systemd/llama.service"

# Upgrade only our own Bash hook. Keep its implementation in the checkout.
python3 - <<'PY'
from pathlib import Path
import re, shlex

rc = Path.home() / '.bashrc'
text = rc.read_text() if rc.exists() else ''
hook = f"source {shlex.quote(str(Path.cwd() / 'live/pi.bash'))} # pi-loadout"
old = 'pi() { systemd-run --user --scope --quiet --slice=pi.slice nice -n 19 pi "$@"; }'
if hook not in text.splitlines():
    for line in text.splitlines():
        if line == old or (line.startswith('source ') and line.endswith('/pi.bash # pi-loadout')):
            rc.write_text(text.replace(line, hook, 1))
            break
    else:
        if re.search(r'^\s*(?:function\s+pi\b|pi\s*\(\s*\)|alias\s+pi=)', text, re.M):
            raise SystemExit(f'Existing pi definition left unchanged. Review before adding: {hook}')
        with rc.open('a') as out:
            out.write(f'\n{hook}\n')
PY
