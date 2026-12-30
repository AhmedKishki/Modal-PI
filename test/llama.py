"""Test of extensions/llama.ts: llama.service starts only when Pi needs the local router.

A stand-in for systemctl records its arguments. No router and no model are needed: the requests to
the llama.cpp models may fail.

Run from the repository root: python3 test/llama.py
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
START = ["--user", "start", "llama.service"]
LOCAL = "http://127.0.0.1:9931"
REMOTE = "http://127.0.0.1:1"

tmp = Path(tempfile.mkdtemp())
agent_dir = tmp / "agent"
agent_dir.mkdir()
(agent_dir / "settings.json").write_text(json.dumps({"retry": {"enabled": False}, "tuiMode": "fullscreen"}))
calls = tmp / "calls.jsonl"
fake_bin = tmp / "bin"
fake_bin.mkdir()
(fake_bin / "systemctl").write_text(f"""#!/usr/bin/env python3
import json, sys
with open({str(calls)!r}, "a") as log:
    log.write(json.dumps(sys.argv[1:]) + "\\n")
""")
(fake_bin / "systemctl").chmod(0o755)


def extensions(*names: str) -> list[str]:
    return [part for name in names for part in ("-e", str(Path(name).resolve()))]


def environment(router: str) -> dict[str, str]:
    """Pi's environment, with one stored model on the router."""
    model = {"id": "test", "name": "test", "provider": "llama.cpp", "api": "openai-completions", "baseUrl": f"{router}/v1",
             "reasoning": False, "input": ["text"], "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0},
             "contextWindow": 8192, "maxTokens": 1024}
    (agent_dir / "models-store.json").write_text(json.dumps({"llama.cpp": {"models": [model], "checkedAt": 0}}))
    calls.unlink(missing_ok=True)
    return {**os.environ, "HOME": str(tmp), "PATH": os.pathsep.join([str(fake_bin), os.environ["PATH"]]),
            "PI_CODING_AGENT_DIR": str(agent_dir), "PI_OFFLINE": "1", "SCRIPTED_CALLS": "[]", "LLAMA_BASE_URL": router}


def started() -> list[list[str]]:
    return [json.loads(line) for line in calls.read_text().splitlines()] if calls.exists() else []


results = []


def check(case: str, condition: bool, text) -> None:
    print(f"PASS {case}" if condition else f"FAIL {case}: got {str(text)[:300]!r}")
    results.append(condition)


for case, router, model, expected in [
    ("L1 a request to a model on the local router starts it", LOCAL, "llama.cpp/test", [START]),
    ("L2 a request to a model on another router does not", REMOTE, "llama.cpp/test", []),
    ("L3 a request to another provider does not", LOCAL, "scripted/model", []),
]:
    run = subprocess.run([PI, "--no-session", *extensions("extensions/llama.ts", "test/scripted-model.ts"), "--model", model, "-p", "go"],
                         cwd=tmp, env=environment(router), capture_output=True, text=True, timeout=60)
    check(case, started() == expected, (started(), run.stdout, run.stderr))

terminal = pexpect.spawn(PI, ["--no-session", *extensions("extensions/navigation.ts", "extensions/llama.ts", "test/scripted-model.ts"),
                              "--model", "scripted/model"],
                         cwd=str(tmp), dimensions=(32, 110), encoding="utf-8", timeout=15, env=environment(LOCAL))
try:
    terminal.expect_exact("i prompt (insert)")
    check("L4 opening Pi does not start the router", started() == [], started())
    terminal.send("/llama\r")
    terminal.expect(["Retry", "Download model"])
    check("L5 /llama starts the router", started() == [START], started())
finally:
    terminal.close(force=True)

shutil.rmtree(tmp)
sys.exit(0 if all(results) else 1)
