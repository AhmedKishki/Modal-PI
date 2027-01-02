"""Test of extensions/quit.ts: /quit-all.

Q1, Q2 and Q4: pi runs in RPC mode with a stand-in for systemctl that records its arguments.
Q3: pi runs in a terminal inside a slice of its own, piquittest.slice, and /quit-all stops that
slice for real, so pi also gets SIGTERM, as it does in pi.slice. No real pi session is stopped.
No model is needed.

Run from the repository root: python3 test/quit.py
"""

import json
import os
import pexpect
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


def quit_all(mode: str = "", remove_folder: bool = False) -> tuple[bool, str]:
    """Send /quit-all to pi in RPC mode; return whether pi exited and what it printed."""
    folder = tmp / "work"
    folder.mkdir(exist_ok=True)
    proc = subprocess.Popen(
        [PI, "--mode", "rpc", "--no-session", *EXTENSIONS, "--model", "scripted/model"], cwd=folder,
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
        env={**os.environ, "PATH": os.pathsep.join([str(fake_bin), os.environ["PATH"]]), "FAKE_SYSTEMCTL": mode,
             "PI_CODING_AGENT_DIR": str(agent_dir), "PI_OFFLINE": "1", "SCRIPTED_CALLS": "[]"},
    )
    if remove_folder:
        proc.stdin.write(json.dumps({"type": "get_state"}) + "\n")
        proc.stdin.flush()
        while '"get_state"' not in proc.stdout.readline():  # pi has started
            pass
        folder.rmdir()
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

calls.unlink(missing_ok=True)
exited, out = quit_all(remove_folder=True)
check("Q4 works after the session's folder is gone", exited and calls.exists(), (exited, out[-300:]))

# Q3 runs a copy of quit.ts that stops piquittest.slice. If the copy still named pi.slice,
# it would stop the real pi sessions, so the test refuses to run.
TEST_SLICE = "piquittest.slice"
copy = Path("extensions/quit.ts").read_text().replace('"pi.slice"', f'"{TEST_SLICE}"')
if '"pi.slice"' in copy or TEST_SLICE not in copy:
    sys.exit("Q3 not run: the copy of quit.ts would still stop pi.slice")
(tmp / "quit.ts").write_text(copy)

(agent_dir / "settings.json").write_text(json.dumps({"tuiMode": "fullscreen"}))
terminal = pexpect.spawn(
    "systemd-run", ["--user", "--scope", "--quiet", f"--slice={TEST_SLICE}", PI, "--no-session",
                    "-e", str(tmp / "quit.ts"), "-e", str(Path("extensions/navigation.ts").resolve()),
                    "-e", str(Path("test/scripted-model.ts").resolve()), "--model", "scripted/model"],
    cwd=str(tmp), dimensions=(32, 110), encoding="utf-8", timeout=15,
    env={**os.environ, "HOME": str(tmp), "PI_CODING_AGENT_DIR": str(agent_dir), "PI_OFFLINE": "1", "SCRIPTED_CALLS": "[]"},
)
try:
    terminal.expect_exact("i prompt (insert)")
    terminal.send("/qa")
    terminal.expect_exact("→ quit-all")
    terminal.send("\r")  # a fuzzy selection still needs confirmation
    terminal.expect_exact("Quit all Pi sessions")
    terminal.send("\r")  # cancel is selected by default
    terminal.expect_exact("normal")
    terminal.send("/quit-all\r")
    terminal.expect_exact("Quit all Pi sessions")
    terminal.send("\x1b[B\r")
    terminal.expect(pexpect.EOF)
    shown = terminal.before
    check("Q3 only an explicit confirmation stops the test slice", "stale" not in shown and 'command:quit-all" error' not in shown, shown[-400:])
finally:
    terminal.close(force=True)

shutil.rmtree(tmp)
sys.exit(0 if all(results) else 1)
