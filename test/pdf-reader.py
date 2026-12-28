"""End-to-end test of extensions/pdf-reader.ts.

pi runs in print mode with a scripted model (test/scripted-model.ts) that calls pdf_reader once.
Stand-ins check Poppler invocation and output truncation. A two-page fixture checks real Poppler
when installed. The checks read the tool result from the session file.

Run from the repository root: python3 test/pdf-reader.py
"""

import base64
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True
from pdf_fixture import sample_pdf

# pi by its real path: through its symlink the launcher needs readlink on PATH.
PI = str(Path(shutil.which("pi")).resolve())
EXTENSIONS = ["-e", str(Path("extensions/pdf-reader.ts").resolve()), "-e", str(Path("test/scripted-model.ts").resolve())]

tmp = Path(tempfile.mkdtemp())
agent_dir = tmp / "agent"
agent_dir.mkdir()
(agent_dir / "settings.json").write_text(json.dumps({"retry": {"enabled": False}}))
fake_bin = tmp / "bin"
fake_bin.mkdir()
(fake_bin / "pdfinfo").write_text("#!/usr/bin/env python3\nprint('Pages: 230')\n")
(fake_bin / "pdftotext").write_text("""#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
book = os.path.basename(args[-2])
if book == "missing.pdf":
    sys.exit("I/O Error: Couldn't open file 'missing.pdf': No such file or directory.")
first, last = int(args[args.index("-f") + 1]), int(args[args.index("-l") + 1])
if book == "book.pdf":
    print(json.dumps([os.getcwd(), *args]))
for n in range(first, last + 1):
    print(f"text of page {n}")
    if book == "long.pdf":
        for i in range(3000):
            print(i)
    if book == "long-line.pdf":
        print("🍃" * 14000)
    if book == "ligature.pdf":
        print("opera\\x05on")
    print("\\f", end="")
""")
# The stand-in writes its own arguments where pdftoppm writes the picture.
(fake_bin / "pdftoppm").write_text("""#!/usr/bin/env python3
import sys
open(sys.argv[-1] + ".png", "w").write(" ".join(sys.argv[1:-2]))
""")
for command in ("pdfinfo", "pdftotext", "pdftoppm"):
    (fake_bin / command).chmod(0o755)
# PATH with the stand-ins, and PATH with only node: /bin and /usr/bin hold real Poppler.
WITH_STAND_IN = os.pathsep.join([str(fake_bin), os.environ["PATH"]])
# node can itself live in /usr/bin, so link it alone into a folder of its own.
only_node = tmp / "only-node"
only_node.mkdir()
(only_node / "node").symlink_to(shutil.which("node"))
WITHOUT = str(only_node)
runs = 0
images = []


def call(arguments: dict, path: str) -> tuple[Path, str, bool]:
    """Let the scripted model call pdf_reader once; return the session folder, the result's text and its error flag."""
    global runs, images
    runs += 1
    images = []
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
                images = [part for part in message["content"] if part["type"] == "image"]
                return folder, "".join(part.get("text", "") for part in message["content"]), message["isError"]
    return folder, "", False


results = []


def check(case: str, condition: bool, text) -> None:
    print(f"PASS {case}" if condition else f"FAIL {case}: got {str(text)[:300]!r}")
    results.append(condition)


folder, text, error = call({"book": "book.pdf", "pages": "221-223"}, WITH_STAND_IN)
check("R1 runs pdftotext -layout -f <first> -l <last> <book> - in the session folder",
      not error and text.startswith("PDF pages: 230\n\n--- page 221 ---\n" + json.dumps([str(folder), "-layout", "-f", "221", "-l", "223", str(folder / "book.pdf"), "-"])), text)
check("R2 each page starts with its number",
      not error and text.endswith("text of page 221\n\n--- page 222 ---\ntext of page 222\n\n--- page 223 ---\ntext of page 223"), text)

folder, text, error = call({"book": "book.pdf", "pages": "7"}, WITH_STAND_IN)
check("R3 one page", not error and json.dumps([str(folder), "-layout", "-f", "7", "-l", "7", str(folder / "book.pdf"), "-"]) in text, text)

_, text, error = call({"book": "book.pdf", "pages": "seven"}, WITH_STAND_IN)
check("R4 pages that are not a page or a range are an error", error and 'pages must be a page or a range' in text, text)

_, text, error = call({"book": "missing.pdf", "pages": "1"}, WITH_STAND_IN)
check("R5 a failed command is an error with its last line",
      error and "pdftotext failed: I/O Error: Couldn't open file 'missing.pdf': No such file or directory." in text, text)

long_args = {"book": str(tmp / "long.pdf"), "pages": "1"}
_, text, error = call(long_args, WITH_STAND_IN)
part, _, note = text.rpartition("\n\n[Output cut")
check("R6 a long output is cut at 2000 lines with a continuation",
      not error and part.endswith("\n1997") and "offset=" in note, text)
if "offset=" in note:
    offset = int(note.split("offset=")[1].split()[0])
    _, continued, error = call({**long_args, "offset": offset}, WITH_STAND_IN)
    check("R6b continuation resumes at the next line", not error and "\n1998\n1999\n" in continued and continued.endswith("2999"), continued)

wide_args = {"book": "long-line.pdf", "pages": "1"}
_, text, error = call(wide_args, WITH_STAND_IN)
wide_offset = len("--- page 1 ---\ntext of page 1")
check("R6c stops before an oversized line", not error and f"offset={wide_offset} " in text, text)
_, text, error = call({**wide_args, "offset": wide_offset}, WITH_STAND_IN)
check("R6d oversized line still returns text and advances", not error and "🍃🍃" in text and "\ufffd" not in text
      and f"use the same pages with offset={wide_offset + 12799} " in text, text)

_, text, error = call({"book": "book.pdf", "pages": "1"}, WITHOUT)
check("R7 without Poppler, the error says how to install it", error and "PDF reading needs pdfinfo: install poppler-utils" in text, text)

for pages, expected in [("0", "positive"), ("1-0", "ascending"),
                        ("9007199254740993", "positive"), ("1-21", "at most 20"), ("229-231", "PDF has 230 pages")]:
    _, text, error = call({"book": "book.pdf", "pages": pages}, WITH_STAND_IN)
    check(f"R8 invalid range {pages}", error and expected in text and "--- page" not in text, text)

_, text, error = call({"book": "ligature.pdf", "pages": "1"}, WITH_STAND_IN)
check("R11 a control character becomes the missing-glyph mark", not error and "opera\ufffdon" in text and "\x05" not in text, text)

_, text, error = call({"book": "book.pdf", "pages": "7", "image": True}, WITH_STAND_IN)
check("R12 image returns one page as a PNG from pdftoppm", not error and "--- page 7 as an image ---" in text
      and [image["mimeType"] for image in images] == ["image/png"]
      and base64.b64decode(images[0]["data"]) == b"-png -scale-to 1600 -f 7 -l 7 -singlefile", text)

_, text, error = call({"book": "book.pdf", "pages": "7-8", "image": True}, WITH_STAND_IN)
check("R13 image rejects a range", error and "image needs a single page" in text, text)

if shutil.which("pdftotext") and shutil.which("pdfinfo"):
    pdf = tmp / "sample.pdf"
    pdf.write_bytes(sample_pdf())
    _, text, error = call({"book": str(pdf), "pages": "1-3"}, os.environ["PATH"])
    check("R9 real PDF rejects 1-3", error and "PDF has 2 pages" in text and "Fixture page" not in text, text)
    _, text, error = call({"book": str(pdf), "pages": "2"}, os.environ["PATH"])
    check("R10 real PDF reads exactly page 2", not error and text == "PDF pages: 2\n\n--- page 2 ---\nFixture page two.", text)
    _, text, error = call({"book": str(pdf), "pages": "2", "image": True}, os.environ["PATH"])
    check("R14 real PDF page comes back as a PNG", not error and len(images) == 1
          and base64.b64decode(images[0]["data"]).startswith(b"\x89PNG\r\n\x1a\n"), text)
else:
    print("SKIP R9, R10 and R14: Poppler is needed for the real PDF checks")

shutil.rmtree(tmp)
sys.exit(0 if all(results) else 1)
