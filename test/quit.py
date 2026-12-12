"""Test of extensions/quit.ts: /quit-all.

pi runs in RPC mode with a stand-in for systemctl that records its arguments,
so no real pi session is stopped. No model is needed.

Run from the repository root: python3 test/quit.py
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

PI = shutil.which("pi")
EXTENSIONS = ["-e", str(Path("extensions/quit.ts").resolve()), "-e", str(Path("test/scripted-model.ts").resolve())]

tmp = Path(tempfile.mkdtemp())
agent_dir = tmp / "agent"
agent_dir.mkdir()
(agent_dir / "settings.json").write_text(json.dumps({"retry": {"enabled": False}}))
calls = tmp / "systemctl-args.json"
fake_bin = tmp / "bin"
fake_bin.mkdir()
(fake_bin / "systemctl").write_text(f"""#!/usr/bin/env python3
import json, os, sys
open({str(calls)!r}, "w").write(json.dumps(sys.argv[1:]))
if os.environ.get("FAKE_SYSTEMCTL") == "fail":
    sys.exit("Unit pi.slice not loaded.")
""")
(fake_bin / "systemctl").chmod(0o755)


def quit_all(mode: str = "") -> tuple[bool, str]:
    """Send /quit-all to pi in RPC mode; return whether pi exited and what it printed."""
    proc = subprocess.Popen(
        [PI, "--mode", "rpc", "--no-session", *EXTENSIONS, "--model", "scripted/model"], cwd=tmp,
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
        env={**os.environ, "PATH": os.pathsep.join([str(fake_bin), os.environ["PATH"]]), "FAKE_SYSTEMCTL": mode,
             "PI_CODING_AGENT_DIR": str(agent_dir), "PI_OFFLINE": "1", "SCRIPTED_CALLS": "[]"},
    )
    proc.stdin.write(json.dumps({"type": "prompt", "message": "/quit-all"}) + "\n")
    proc.stdin.flush()  # stdin stays open: pi must quit on its own
    try:
        proc.wait(timeout=15)
        exited = True
    except subprocess.TimeoutExpired:
        proc.terminate()
        exited = False
    return exited, proc.communicate(timeout=10)[0]


results = []


def check(case: str, condition: bool, text) -> None:
    print(f"PASS {case}" if condition else f"FAIL {case}: got {str(text)[:300]!r}")
    results.append(condition)


exited, out = quit_all()
args = json.loads(calls.read_text()) if calls.exists() else []
check("Q1 stops pi.slice and quits", exited and args == ["--user", "--no-block", "stop", "pi.slice"], (exited, args))

calls.unlink(missing_ok=True)
exited, out = quit_all("fail")
check("Q2 a failed stop is shown and pi stays", not exited and "Unit pi.slice not loaded." in out, (exited, out[-300:]))

shutil.rmtree(tmp)
sys.exit(0 if all(results) else 1)
