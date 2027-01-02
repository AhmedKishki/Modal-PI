"""Test of extensions/questionnaire.ts in a terminal: the scripted model asks a question with two
parts. The test picks a choice for the first and writes an answer for the second.

Run from the repository root: python3 test/questionnaire.py
"""

import json
import os
import pexpect
import re
import shutil
import sys
import tempfile
from pathlib import Path

tmp = Path(tempfile.mkdtemp())
(tmp / "settings.json").write_text(json.dumps({"quietStartup": True, "tuiMode": "fullscreen"}))
call = {"name": "questionnaire", "arguments": {"questions": [
    {"id": "storage", "label": "Storage", "prompt": "Where should notes be saved?",
     "options": [{"value": "day", "label": "Per day"}, {"value": "topic", "label": "Per topic"}]},
    {"id": "format", "label": "Format", "prompt": "Which format?",
     "options": [{"value": "md", "label": "Markdown"}, {"value": "txt", "label": "Plain text"}]},
]}}
terminal = pexpect.spawn(
    shutil.which("pi"), ["--session-dir", str(tmp / "sessions"), "-e", str(Path("extensions/questionnaire.ts").resolve()),
                         "-e", str(Path("test/scripted-model.ts").resolve()), "--model", "scripted/model", "go"],
    cwd=str(tmp), dimensions=(32, 110), encoding="utf-8", timeout=20,
    env={**os.environ, "HOME": str(tmp), "PI_CODING_AGENT_DIR": str(tmp), "PI_OFFLINE": "1", "SCRIPTED_CALLS": json.dumps([call])},
)
results = []


def check(case: str, condition: bool, text: str) -> None:
    print(f"PASS {case}" if condition else f"FAIL {case}: got {text[-300:]!r}")
    results.append(condition)


try:
    terminal.expect_exact("Where should notes be saved?")
    # A terminal title also ends in BEL, so leave those sequences out.
    shown = re.sub(r"\x1b\][^\x07\x1b]*(\x07|\x1b\\)", "", terminal.before)
    check("Q1 the bell rings when the question appears", "\x07" in shown, shown)
    terminal.expect_exact("3. Type something.")
    terminal.send("\x1b[B\r")  # second choice
    terminal.expect_exact("2. Plain text")
    terminal.send("\x1b[B\x1b[B\r")  # free entry
    terminal.expect_exact("Your answer:")
    terminal.send("org-mode\r")
    terminal.expect_exact("Press Enter to submit")
    terminal.send("\r")
    terminal.expect_exact("done")
    session = next((tmp / "sessions").rglob("*.jsonl")).read_text()
    answers = [entry["message"]["content"][0]["text"] for entry in map(json.loads, session.splitlines())
               if entry["type"] == "message" and entry["message"]["role"] == "toolResult"]
    check("Q2 the choice and the written answer reach the model",
          answers == ["Storage: user selected: 2. Per topic\nFormat: user wrote: org-mode"], str(answers))
finally:
    terminal.close(force=True)
    shutil.rmtree(tmp)
sys.exit(0 if len(results) == 2 and all(results) else 1)
