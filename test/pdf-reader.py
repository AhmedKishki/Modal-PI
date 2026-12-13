"""End-to-end test of extensions/pdf-reader.ts.

pi runs in print mode with a scripted model (test/scripted-model.ts) that calls pdf_reader once.
A stand-in for pdftotext prints its folder and arguments, then one line per page, each page ended
with a form feed as pdftotext ends it, so no PDF is needed. The checks read the tool result from
the session file.

Run from the repository root: python3 test/pdf-reader.py
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

# pi by its real path: through its symlink the launcher needs readlink, which PATH lacks in R7.
PI = str(Path(shutil.which("pi")).resolve())
EXTENSIONS = ["-e", str(Path("extensions/pdf-reader.ts").resolve()), "-e", str(Path("test/scripted-model.ts").resolve())]

tmp = Path(tempfile.mkdtemp())
agent_dir = tmp / "agent"
agent_dir.mkdir()
(agent_dir / "settings.json").write_text(json.dumps({"retry": {"enabled": False}}))
fake_bin = tmp / "bin"
fake_bin.mkdir()
(fake_bin / "pdftotext").write_text("""#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
if "missing.pdf" in args:
    sys.exit("I/O Error: Couldn't open file 'missing.pdf': No such file or directory.")
first, last = int(args[args.index("-f") + 1]), int(args[args.index("-l") + 1])
print(json.dumps([os.getcwd(), *args]))
for n in range(first, last + 1):
    print(f"text of page {n}")
    if "long.pdf" in args:
        for i in range(3000):
            print(i)
    print("\\f", end="")
""")
(fake_bin / "pdftotext").chmod(0o755)
# PATH with the stand-in, and PATH with only node: /bin and /usr/bin hold the real pdftotext.
WITH_STAND_IN = os.pathsep.join([str(fake_bin), os.environ["PATH"]])
WITHOUT = str(Path(shutil.which("node")).parent)
runs = 0


def call(arguments: dict, path: str) -> tuple[Path, str, bool]:
    """Let the scripted model call pdf_reader once; return the session folder, the result's text and its error flag."""
    global runs
    runs += 1
    folder = tmp / f"run{runs}"
    folder.mkdir()
    subprocess.run(
        [PI, "--offline", *EXTENSIONS, "--model", "scripted/model", "-p", "go"],
        cwd=folder, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=60,
        env={**os.environ, "PATH": path, "PI_CODING_AGENT_DIR": str(agent_dir),
             "SCRIPTED_CALLS": json.dumps([{"name": "pdf_reader", "arguments": arguments}])},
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


folder, text, error = call({"book": "book.pdf", "pages": "221-223"}, WITH_STAND_IN)
check("R1 runs pdftotext -layout -f <first> -l <last> <book> - in the session folder",
      not error and text.startswith("--- page 221 ---\n" + json.dumps([str(folder), "-layout", "-f", "221", "-l", "223", "book.pdf", "-"])), text)
check("R2 each page starts with its number",
      not error and text.endswith("text of page 221\n\n--- page 222 ---\ntext of page 222\n\n--- page 223 ---\ntext of page 223"), text)

folder, text, error = call({"book": "book.pdf", "pages": "7"}, WITH_STAND_IN)
check("R3 one page", not error and json.dumps([str(folder), "-layout", "-f", "7", "-l", "7", "book.pdf", "-"]) in text, text)

_, text, error = call({"book": "book.pdf", "pages": "seven"}, WITH_STAND_IN)
check("R4 pages that are not a page or a range are an error", error and 'pages must be a page or a range' in text, text)

_, text, error = call({"book": "missing.pdf", "pages": "1"}, WITH_STAND_IN)
check("R5 a failed command is an error with its last line",
      error and "pdftotext failed: I/O Error: Couldn't open file 'missing.pdf': No such file or directory." in text, text)

_, text, error = call({"book": "long.pdf", "pages": "1"}, WITH_STAND_IN)
check("R6 a long output is cut at 2000 lines with a note",
      not error and "\n1996\n\n[Output cut at 2000 lines or 50.0KB: 2000 of 3003 lines," in text and "\n1997" not in text, text)

_, text, error = call({"book": "book.pdf", "pages": "1"}, WITHOUT)
check("R7 without pdftotext, the error says how to install it", error and "pdf_reader needs pdftotext: install poppler-utils" in text, text)

shutil.rmtree(tmp)
sys.exit(0 if all(results) else 1)
