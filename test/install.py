"""Test of install.sh.

The script runs with HOME and pi's settings folder in a temporary folder.
Stand-ins for npm, systemctl and curl record their calls; pi itself runs.
PATH holds only the stand-ins, pi, node and the system folders, so uv and llama are missing at
first.

Run from the repository root: python3 test/install.py
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(".").resolve()
tmp = Path(tempfile.mkdtemp())
agent_dir = tmp / ".pi" / "agent"
agent_dir.mkdir(parents=True)
(agent_dir / "settings.json").write_text(json.dumps({"theme": "dark", "defaultTools": ["+codemode"]}))
calls = tmp / "calls.jsonl"
fake_bin = tmp / "bin"
fake_bin.mkdir()
RECORDER = """#!/usr/bin/env python3
import json, os, sys
name = os.path.basename(sys.argv[0])
with open(CALLS, "a") as log:
    log.write(json.dumps([name, os.getcwd(), *sys.argv[1:]]) + "\\n")
# curl prints an installer that puts a stand-in where the real installer puts the tool.
places = {"https://astral.sh/uv/install.sh": ".local/bin/uv", "https://llama.app/install.sh": ".local/bin/llama"}
if name == "curl":
    place = os.path.join(os.environ["HOME"], places[sys.argv[-1]])
    print(f"mkdir -p {os.path.dirname(place)} && cp {sys.argv[0]} {place}")
""".replace("CALLS", repr(str(calls)))
for name in ("npm", "systemctl", "curl", "shpool"):
    (fake_bin / name).write_text(RECORDER)
    (fake_bin / name).chmod(0o755)
(fake_bin / "pi").symlink_to(shutil.which("pi"))

env = {**os.environ, "HOME": str(tmp), "PI_CODING_AGENT_DIR": str(agent_dir), "PI_OFFLINE": "1",
       "PATH": os.pathsep.join([str(fake_bin), str(Path(shutil.which("node")).parent), "/usr/bin", "/bin"])}


def install():
    return subprocess.run(["sh", str(REPO / "install.sh")], cwd=tmp, capture_output=True, text=True, timeout=120, env=env)


contract = agent_dir / 'human-agent-contract.md'
runs = [install()]
installed = contract.read_bytes() if contract.is_file() else None
contract.write_text('custom contract')
runs.append(install())

settings = json.loads((agent_dir / "settings.json").read_text())
logged = [json.loads(line) for line in calls.read_text().splitlines()] if calls.exists() else []
bashrc = (tmp / ".bashrc").read_text() if (tmp / ".bashrc").exists() else ""
results = []


def check(case: str, condition: bool, text) -> None:
    print(f"PASS {case}" if condition else f"FAIL {case}: got {str(text)[:300]!r}")
    results.append(condition)


check("I1 runs", all(run.returncode == 0 for run in runs), [run.stderr[-300:] for run in runs])
check("I2 npm packages", ["npm", str(REPO), "install", "--omit=dev", "--legacy-peer-deps"] in logged, logged)
check("I3 pi package, once", len(settings.get("packages", [])) == 1
      and (agent_dir / settings["packages"][0]).resolve() == REPO, settings)
check("I4 grep, find and ls on, once; other tools and settings kept",
      settings.get("defaultTools") == ["+codemode", "+grep", "+find", "+ls"] and settings.get("theme") == "dark", settings)
check("I5 pi.slice linked", ["systemctl", str(REPO), "--user", "link", str(REPO / "systemd" / "pi.slice")] in logged
      and ["systemctl", str(REPO), "--user", "daemon-reload"] in logged, logged)
check("I6 pi function in ~/.bashrc, once", bashrc.count('live/pi.bash') == 1, bashrc)
check("I7 llama.service enabled and started",
      ["systemctl", str(REPO), "--user", "enable", "--now", str(REPO / "systemd" / "llama.service")] in logged, logged)
check("I8 uv and llama installed once",
      [call[-1] for call in logged if call[0] == "curl"] == ["https://astral.sh/uv/install.sh", "https://llama.app/install.sh"], logged)

check('fresh install copies the bundled contract', installed == (REPO / 'contract/human-agent-contract.md').read_bytes(), installed)
check('reinstall preserves the local contract', contract.read_text() == 'custom contract', contract)
contract.unlink()
(agent_dir / 'AI_HUMAN_AGREEMENT.md').write_text('custom terms')
(tmp / '.bashrc').write_text('export KEEP=1\npi() { systemd-run --user --scope --quiet --slice=pi.slice nice -n 19 pi "$@"; }\n')
install().check_returncode()
check('upgrade keeps custom terms from the old filename', contract.read_text() == 'custom terms', contract)
contract.unlink()
(agent_dir / 'contract.md').write_text('updated terms')
install().check_returncode()
check('upgrade prefers contract.md over the older agreement', contract.read_text() == 'updated terms', contract)
upgraded = (tmp / '.bashrc').read_text()
check('I9 upgrade old pi hook without disturbing user settings', upgraded.count('live/pi.bash') == 1
      and 'pi()' not in upgraded and 'export KEEP=1' in upgraded, upgraded)
(fake_bin / 'pi').unlink()
(fake_bin / 'pi').write_text('#!/bin/sh\nprintf "%s\\n" "$@"\n')
(fake_bin / 'pi').chmod(0o755)
for i, (command, expected) in enumerate([('pi --model "two words"', '--model\ntwo words'), ('pi', ''), ('command pi --version', '--version')], 10):
    result = subprocess.run(['bash', '--noprofile', '--norc', '-c', 'source ~/.bashrc; ' + command],
                            cwd=tmp, env=env, capture_output=True, text=True, timeout=10)
    check(f'I{i} pass through {command}', result.returncode == 0 and result.stdout.strip() == expected, result)

shutil.rmtree(tmp)
sys.exit(0 if all(results) else 1)
