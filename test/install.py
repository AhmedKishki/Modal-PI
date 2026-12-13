"""Test of install.sh.

The script runs twice, with HOME and pi's settings folder in a temporary folder.
Stand-ins for npm and systemctl record their calls; pi itself runs.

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
(agent_dir / "settings.json").write_text(json.dumps({"theme": "dark"}))
calls = tmp / "calls.jsonl"
fake_bin = tmp / "bin"
fake_bin.mkdir()
for name in ("npm", "systemctl"):
    (fake_bin / name).write_text(f"""#!/usr/bin/env python3
import json, os, sys
with open({str(calls)!r}, "a") as log:
    log.write(json.dumps([{name!r}, os.getcwd(), *sys.argv[1:]]) + "\\n")
""")
    (fake_bin / name).chmod(0o755)

env = {**os.environ, "HOME": str(tmp), "PI_CODING_AGENT_DIR": str(agent_dir), "PI_OFFLINE": "1",
       "PATH": os.pathsep.join([str(fake_bin), os.environ["PATH"]])}
runs = [subprocess.run(["sh", str(REPO / "install.sh")], cwd=tmp, capture_output=True, text=True, timeout=120, env=env)
        for _ in range(2)]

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
check("I4 grep, find and ls on; other settings kept",
      settings.get("defaultTools") == ["+grep", "+find", "+ls"] and settings.get("theme") == "dark", settings)
check("I5 pi.slice linked", ["systemctl", str(REPO), "--user", "link", str(REPO / "systemd" / "pi.slice")] in logged
      and ["systemctl", str(REPO), "--user", "daemon-reload"] in logged, logged)
check("I6 pi function in ~/.bashrc, once",
      bashrc.count('pi() { systemd-run --user --scope --quiet --slice=pi.slice nice -n 19 pi "$@"; }') == 1, bashrc)
check("I7 llama.service enabled and started",
      ["systemctl", str(REPO), "--user", "enable", "--now", str(REPO / "systemd" / "llama.service")] in logged, logged)

shutil.rmtree(tmp)
sys.exit(0 if all(results) else 1)
