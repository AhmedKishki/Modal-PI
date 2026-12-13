#!/bin/sh
# Installs the loadout from this folder: uv, llama.cpp, Rust and ebook-hero when they are missing,
# its npm packages, the pi package, grep, find and ls in every session, the pi.slice caps, the
# llama.cpp router and the pi function in ~/.bashrc. Running it again changes nothing.
set -e
cd "$(dirname "$0")"

# The installers put uv and llama in ~/.local/bin, cargo and ebook-hero in ~/.cargo/bin.
PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
command -v uv >/dev/null || curl -LsSf https://astral.sh/uv/install.sh | sh
[ -x "$HOME/.local/bin/llama" ] || curl -LsSf https://llama.app/install.sh | sh
command -v cargo >/dev/null || curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
command -v ebook-hero >/dev/null ||
	cargo install --locked --git https://github.com/AhmedKishki/ebook-hero --branch ebook-reader

npm install --omit=dev --legacy-peer-deps
pi install "$PWD"

node -e '
const fs = require("fs");
const file = process.argv[1];
const settings = JSON.parse(fs.readFileSync(file, "utf8"));
const tools = settings.defaultTools ?? [];
settings.defaultTools = [...tools, ...["+grep", "+find", "+ls"].filter((tool) => !tools.includes(tool))];
fs.writeFileSync(file, JSON.stringify(settings, null, 2) + "\n");
' "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/settings.json"

systemctl --user link "$PWD/systemd/pi.slice"
systemctl --user daemon-reload
systemctl --user enable --now "$PWD/systemd/llama.service"

grep -qs '^pi()' ~/.bashrc || printf '%s\n' \
	'# pi runs in pi.slice at the lowest CPU and disk priority (pi-loadout).' \
	'pi() { systemd-run --user --scope --quiet --slice=pi.slice nice -n 19 pi "$@"; }' >> ~/.bashrc
