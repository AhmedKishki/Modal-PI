#!/bin/sh
# Installs the loadout from this folder: its npm packages, the pi package, grep, find and ls in
# every session, the pi.slice caps, the llama.cpp router and the pi function in ~/.bashrc. Running it
# again changes nothing.
set -e
cd "$(dirname "$0")"

npm install --omit=dev --legacy-peer-deps
pi install "$PWD"

node -e '
const fs = require("fs");
const file = process.argv[1];
const settings = JSON.parse(fs.readFileSync(file, "utf8"));
settings.defaultTools = ["+grep", "+find", "+ls"];
fs.writeFileSync(file, JSON.stringify(settings, null, 2) + "\n");
' "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/settings.json"

systemctl --user link "$PWD/systemd/pi.slice"
systemctl --user daemon-reload
systemctl --user enable --now "$PWD/systemd/llama.service"

grep -qs '^pi()' ~/.bashrc || printf '%s\n' \
	'# pi runs in pi.slice at the lowest CPU and disk priority (pi-loadout).' \
	'pi() { systemd-run --user --scope --quiet --slice=pi.slice nice -n 19 pi "$@"; }' >> ~/.bashrc
