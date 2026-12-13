"""End-to-end test of extensions/ebook-reader.ts.

pi runs in print mode with a scripted model (test/scripted-model.ts) that calls ebook_reader once.
A stand-in for ebook-hero prints its folder and arguments, so no book or model is needed. The checks
read the tool result from the session file.

Run from the repository root: python3 test/ebook-reader.py
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

PI = shutil.which("pi")
EXTENSIONS = ["-e", str(Path("extensions/ebook-reader.ts").resolve()), "-e", str(Path("test/scripted-model.ts").resolve())]

tmp = Path(tempfile.mkdtemp())
agent_dir = tmp / "agent"
agent_dir.mkdir()
(agent_dir / "settings.json").write_text(json.dumps({"retry": {"enabled": False}}))
fake_bin = tmp / "bin"
fake_bin.mkdir()
(fake_bin / "ebook-hero").write_text("""#!/usr/bin/env python3
import json, os, sys
if "missing.pdf" in sys.argv:
    sys.exit("error: missing.pdf: No such file or directory")
if sys.argv[1] == "verify":
    print("none; closest passage 3")
    sys.exit(3)
print(json.dumps([os.getcwd(), *sys.argv[1:]]))
if sys.argv[1] == "outline":
    for n in range(3000):
        print(f"[{n}] entry {n}")
print("embedding 1/2", file=sys.stderr)
print("embedding 2/2", file=sys.stderr)
print("WARN a log line", file=sys.stderr)
print("next: --cursor 7", file=sys.stderr)
""")
(fake_bin / "ebook-hero").chmod(0o755)
# PATH with the stand-in, and PATH with neither it nor a real ebook-hero: only node for pi.
WITH_STAND_IN = os.pathsep.join([str(fake_bin), os.environ["PATH"]])
WITHOUT = os.pathsep.join([str(Path(shutil.which("node")).parent), "/usr/bin", "/bin"])
runs = 0


def call(arguments: dict, path: str) -> tuple[Path, str, bool]:
    """Let the scripted model call ebook_reader once; return the session folder, the result's text and its error flag."""
    global runs
    runs += 1
    folder = tmp / f"run{runs}"
    folder.mkdir()
    subprocess.run(
        [PI, "--offline", *EXTENSIONS, "--model", "scripted/model", "-p", "go"],
        cwd=folder, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=60,
        env={**os.environ, "PATH": path, "PI_CODING_AGENT_DIR": str(agent_dir),
             "SCRIPTED_CALLS": json.dumps([{"name": "ebook_reader", "arguments": arguments}])},
    )
    for file in (agent_dir / "sessions").glob("*/*.jsonl"):
        entries = [json.loads(line) for line in file.read_text().splitlines()]
        if entries[0].get("cwd") != str(folder):
            continue
        for e in entries:
            if e["type"] == "message" and e["message"]["role"] == "toolResult":
                message = e["message"]
                return folder, "".join(part.get("text", "") for part in message["content"]), message["isError"]
    return folder, "", False


results = []


def check(case: str, condition: bool, text) -> None:
    print(f"PASS {case}" if condition else f"FAIL {case}: got {str(text)[:300]!r}")
    results.append(condition)


folder, text, error = call({"book": "book.pdf", "command": "search", "args": ["why does it change", "--top-k", "3"]}, WITH_STAND_IN)
check("R1 runs ebook-hero <command> <book> <args> in the session folder",
      not error and text.startswith(json.dumps([str(folder), "search", "book.pdf", "why does it change", "--top-k", "3"])), text)
check("R2 of stderr, only the next: line follows the output",
      not error and text.endswith("\n\nnext: --cursor 7") and "embedding" not in text and "WARN" not in text, text)

folder, text, error = call({"book": "book.pdf", "command": "info"}, WITH_STAND_IN)
check("R3 args are optional", not error and text.startswith(json.dumps([str(folder), "info", "book.pdf"])), text)

_, text, error = call({"book": "missing.pdf", "command": "read", "args": ["104"]}, WITH_STAND_IN)
check("R4 a failed command is an error with its last line",
      error and "ebook-hero read failed: error: missing.pdf: No such file or directory" in text, text)

_, text, error = call({"book": "book.pdf", "command": "info"}, WITHOUT)
check("R5 without ebook-hero, the error says how to install it", error and "ebook_reader needs ebook-hero" in text, text)

_, text, error = call({"book": "book.pdf", "command": "verify", "args": ["a quote not in the book"]}, WITH_STAND_IN)
check("R6 verify's verdict none (exit code 3) is a result", not error and text == "none; closest passage 3", text)

_, text, error = call({"book": "book.pdf", "command": "outline"}, WITH_STAND_IN)
check("R7 a long output is cut at 2000 lines with a note, and the next: line follows",
      not error and "\n[1998] entry 1998\n\n[Output cut at 2000 lines or 50.0KB: 2000 of 3001 lines," in text
      and "[1999] entry" not in text and text.endswith("\n\nnext: --cursor 7"), text)

shutil.rmtree(tmp)
sys.exit(0 if all(results) else 1)
