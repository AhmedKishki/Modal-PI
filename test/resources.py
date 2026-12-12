"""Test of extensions/resources.ts, the footer entry with free RAM, CPU and VRAM.

pi runs in RPC mode, which sends the footer entry as a setStatus message on
stdout. A stand-in for nvidia-smi reports two GPUs. No model is needed.

Run from the repository root: python3 test/resources.py
"""

import json
import os
import re
import select
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

PI = shutil.which("pi")
EXTENSIONS = ["-e", str(Path("extensions/resources.ts").resolve()), "-e", str(Path("test/scripted-model.ts").resolve())]

tmp = Path(tempfile.mkdtemp())
agent_dir = tmp / "agent"
agent_dir.mkdir()
(agent_dir / "settings.json").write_text(json.dumps({"retry": {"enabled": False}}))
calls = tmp / "nvidia-smi-calls"
fake_bin = tmp / "bin"
fake_bin.mkdir()
(fake_bin / "nvidia-smi").write_text(f"#!/bin/sh\necho called >> {calls}\nprintf '3000\\n5000\\n'\n")
(fake_bin / "nvidia-smi").chmod(0o755)
ENV = {**os.environ, "PI_CODING_AGENT_DIR": str(agent_dir), "PI_OFFLINE": "1"}
FAKE_GPU = {**ENV, "PATH": os.pathsep.join([str(fake_bin), os.environ["PATH"]])}


def footer(command: list[str], env: dict) -> str:
    """Start pi in RPC mode; return the first text of its "resources" footer entry."""
    proc = subprocess.Popen([*command, PI, "--mode", "rpc", "--no-session", *EXTENSIONS, "--model", "scripted/model"],
                            cwd=tmp, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                            text=True, env=env)
    deadline = time.time() + 20
    text = ""
    while not text and time.time() < deadline:
        if select.select([proc.stdout], [], [], deadline - time.time())[0]:
            line = proc.stdout.readline()
            if not line:
                break
            message = json.loads(line)
            if message.get("method") == "setStatus" and message.get("statusKey") == "resources":
                text = message.get("statusText") or ""
    proc.terminate()
    proc.wait(timeout=10)
    return text


def mem_total_gib() -> float:
    return int(re.search(r"^MemTotal:\s+(\d+) kB", Path("/proc/meminfo").read_text(), re.M)[1]) / 1024**2


results = []


def check(case: str, condition: bool, text: str) -> None:
    print(f"PASS {case}" if condition else f"FAIL {case}: got {text[:300]!r}")
    results.append(condition)


text = footer([], ENV)
check("R1 free RAM and CPU", re.fullmatch(r"free: RAM \d+\.\d GiB, CPU \d+%(, VRAM \d+\.\d GiB)?", text) is not None, text)

text = footer([], FAKE_GPU)
check("R2 free VRAM of all GPUs", text.endswith(", VRAM 7.8 GiB") and calls.exists(), text)

calls.unlink(missing_ok=True)
subprocess.run([PI, "--no-session", *EXTENSIONS, "--model", "scripted/model", "-p", "go"],
               cwd=tmp, stdin=subprocess.DEVNULL, capture_output=True, timeout=60, env=FAKE_GPU)
check("R3 no footer work in print mode", not calls.exists(), "nvidia-smi was called")

if subprocess.run(["systemctl", "--user", "cat", "pi.slice"], capture_output=True).returncode != 0:
    print("SKIP R4 in pi.slice: pi.slice is not installed")
else:
    text = footer(["systemd-run", "--user", "--scope", "--quiet", "--slice=pi.slice"], ENV)
    match = re.match(r"(\d+) process(es)? · free: RAM (\d+\.\d) GiB", text)
    check("R4 in pi.slice: its processes and RAM under its cap",
          match is not None and int(match[1]) >= 1 and float(match[3]) <= mem_total_gib() / 2 + 0.05, text)

shutil.rmtree(tmp)
sys.exit(0 if all(results) else 1)
