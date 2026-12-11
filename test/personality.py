"""End-to-end test of extensions/personality.ts.

pi runs in print mode against a model address where nothing listens. The
request fails, but pi still saves the system prompt in the session file,
and the checks read it from there. No model or API key is needed.

Run from the repository root: python3 test/personality.py
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

EXTENSION = Path("extensions/personality.ts").resolve()
ABAS_RULES = Path("personalities/abas.md").read_text().strip()
ABAS_SECTION = f"<personality>\nYour personality is abas.\n\n{ABAS_RULES}\n</personality>"
DEAD_MODEL = {
    "providers": {
        "dead": {
            "baseUrl": "http://127.0.0.1:9/v1",
            "api": "openai-completions",
            "apiKey": "unused",
            "models": [{"id": "none"}],
        }
    }
}

tmp = Path(tempfile.mkdtemp())
agent_dir = tmp / "agent"
agent_dir.mkdir()
(agent_dir / "models.json").write_text(json.dumps(DEAD_MODEL))
# Without this, pi retries each failed request with backoff and a case takes 15 s.
(agent_dir / "settings.json").write_text(json.dumps({"retry": {"enabled": False}}))
env = {**os.environ, "PI_CODING_AGENT_DIR": str(agent_dir)}


def pi(folder: Path, *args: str) -> str:
    """Run pi in print mode inside folder and return what it printed."""
    folder.mkdir(exist_ok=True)
    result = subprocess.run(
        ["pi", "--offline", "-e", str(EXTENSION), "--model", "dead/none", *args],
        cwd=folder, env=env, stdin=subprocess.DEVNULL,
        capture_output=True, text=True, timeout=60,
    )
    return result.stdout + result.stderr


def sessions(folder: Path) -> list[list[dict]]:
    """The entries of every session started in folder, oldest session first."""
    found = []
    for file in sorted((agent_dir / "sessions").glob("*/*.jsonl")):
        entries = [json.loads(line) for line in file.read_text().splitlines()]
        if entries[0].get("cwd") == str(folder):
            found.append(entries)
    return found


def stored_names(entries: list[dict]) -> list[str]:
    """Personality names the extension stored in the session."""
    return [e["data"]["name"] for e in entries
            if e["type"] == "custom" and e.get("customType") == "personality"]


def sections(entries: list[dict]) -> list[str | None]:
    """Each value the system messages give the personality section; None means removed."""
    values = []
    for e in entries:
        if e["type"] == "message" and e["message"]["role"] == "system":
            given = e["message"].get("sections") or {}
            if "personality" in given:
                values.append(given["personality"])
    return values


def check(case: str, folder: Path, condition: bool, reason: str) -> bool:
    print(f"PASS {case}" if condition else f"FAIL {case}: {reason}")
    if not condition:
        print(f"  sessions: {[(stored_names(s), sections(s)) for s in sessions(folder)]}")
    return condition


results = []

folder = tmp / "A"
pi(folder, "-p", "hi")
s = sessions(folder)
results.append(check("A pi adds no section", folder,
                     len(s) == 1 and sections(s[0]) == [],
                     "expected one session without a personality section"))

folder = tmp / "B"
pi(folder, "-p", "/personality abas", "hi")
s = sessions(folder)
results.append(check("B abas in an empty session", folder,
                     len(s) == 1 and stored_names(s[0]) == ["abas"] and sections(s[0]) == [ABAS_SECTION],
                     "expected one session storing abas with the abas section"))

folder = tmp / "C"
pi(folder, "-p", "hi", "/personality abas", "hi")
s = sessions(folder)
results.append(check("C abas after a message starts a new session", folder,
                     len(s) == 2 and sections(s[0]) == []
                     and stored_names(s[1]) == ["abas"] and sections(s[1]) == [ABAS_SECTION],
                     "expected the old session unchanged and a new abas session"))

folder = tmp / "D"
output = pi(folder, "-p", "/personality nope", "hi")
s = sessions(folder)
results.append(check("D unknown name changes nothing", folder,
                     len(s) == 1 and stored_names(s[0]) == [] and sections(s[0]) == [] and "nope" in output,
                     f"expected one plain session and an error naming 'nope'; output: {output.strip()!r}"))

folder = tmp / "B"
pi(folder, "-c", "-p", "hi")
s = sessions(folder)
results.append(check("E resuming keeps abas", folder,
                     len(s) == 1 and len(sections(s[0])) > 0
                     and all(v == ABAS_SECTION for v in sections(s[0])),
                     "expected the resumed session to keep the abas section unchanged"))

folder = tmp / "F"
pi(folder, "-p", "/personality abas", "hi", "/personality abas", "hi")
s = sessions(folder)
results.append(check("F setting the active personality again", folder,
                     len(s) == 1 and stored_names(s[0]) == ["abas"],
                     "expected one session storing abas once"))

shutil.rmtree(tmp)
sys.exit(0 if all(results) else 1)
