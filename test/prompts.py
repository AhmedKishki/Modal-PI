"""Test of the prompt templates in prompts/.

pi runs each command in print mode with a scripted model (test/scripted-model.ts)
that only answers "done". The checks read the message pi sent from the session
file, so no model, key or internet is needed.

Run from the repository root: python3 test/prompts.py
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

PI = shutil.which("pi")
PROMPTS = Path("prompts").resolve()
MODEL = Path("test/scripted-model.ts").resolve()

tmp = Path(tempfile.mkdtemp())
agent_dir = tmp / "agent"
agent_dir.mkdir()
(agent_dir / "settings.json").write_text(json.dumps({"retry": {"enabled": False}}))
runs = 0


def sent(command: str) -> str:
    """Run the command; return the text of the message pi sent to the model."""
    global runs
    runs += 1
    folder = tmp / f"run{runs}"
    folder.mkdir()
    subprocess.run(
        [PI, "--offline", "-e", str(MODEL), "--prompt-template", str(PROMPTS), "--model", "scripted/model", "-p", command],
        cwd=folder, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=60,
        env={**os.environ, "PI_CODING_AGENT_DIR": str(agent_dir)},
    )
    for file in (agent_dir / "sessions").glob("*/*.jsonl"):
        entries = [json.loads(line) for line in file.read_text().splitlines()]
        if entries[0].get("cwd") != str(folder):
            continue
        for e in entries:
            if e["type"] == "message" and e["message"]["role"] == "user":
                content = e["message"]["content"]
                return content if isinstance(content, str) else "".join(part.get("text", "") for part in content)
    return ""


results = []


def check(case: str, condition: bool, text: str) -> None:
    print(f"PASS {case}" if condition else f"FAIL {case}: got {text[:300]!r}")
    results.append(condition)


text = sent("/commit")
check("C1 commit", "git diff --staged" in text and "one subject line" in text
      and "wait for my approval before committing" in text and "  " not in text, text)

text = sent("/commit mention the issue number")
check("C2 commit with a hint", "mention the issue number" in text and "wait for my approval" in text, text)

text = sent("/review")
check("R1 review", "`git status`" in text and "`git diff HEAD`" in text and "focusing on correctness" in text
      and "Change nothing" in text, text)

text = sent("/review security")
check("R2 review with a focus", "focusing on security" in text and "correctness" not in text, text)

text = sent("/review error handling")
check("R3 review with a focus of several words", "focusing on error handling." in text, text)

shutil.rmtree(tmp)
sys.exit(0 if all(results) else 1)
