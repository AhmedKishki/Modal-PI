"""Test of extensions/workspace.ts: the terminal title, the start note and /workspace.

pi runs in RPC mode, which sends the title and the notes as messages on stdout,
with a scripted model (test/scripted-model.ts) that answers "done". HOME is a
temporary folder, so paths in it show as ~. No model is needed.

Run from the repository root: python3 test/workspace.py
"""

import json
import os
import queue
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

PI = shutil.which("pi")
EXTENSIONS = ["-e", str(Path("extensions/workspace.ts").resolve()), "-e", str(Path("test/scripted-model.ts").resolve())]

home = Path(tempfile.mkdtemp())
(home / "work").mkdir()
(home / "other").mkdir()
agent_dir = home / "agent"
agent_dir.mkdir()
(agent_dir / "settings.json").write_text(json.dumps({"retry": {"enabled": False}}))
START = "Workspace: ~/{}. Change it with /workspace <path>."


def session(commands: list[dict], pi_args: tuple = ()) -> list[dict]:
    """Run pi in RPC mode in ~/work and send the commands, each once pi has answered the one before; return what pi sent."""
    proc = subprocess.Popen(
        [PI, "--mode", "rpc", *EXTENSIONS, "--model", "scripted/model", *pi_args], cwd=home / "work",
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
        env={**os.environ, "HOME": str(home), "PI_CODING_AGENT_DIR": str(agent_dir), "PI_OFFLINE": "1",
             "SCRIPTED_CALLS": "[]"},
    )
    lines = queue.Queue()
    threading.Thread(target=lambda: [lines.put(line) for line in proc.stdout], daemon=True).start()
    received = []
    for command in [*commands, {"type": "get_state"}]:
        try:
            proc.stdin.write(json.dumps(command) + "\n")
            proc.stdin.flush()
        except BrokenPipeError:  # pi has exited
            break
        # A prompt that is not a command runs the model: wait for the run to end.
        runs = command["type"] == "prompt" and not command["message"].startswith("/")
        while True:
            try:
                last = json.loads(lines.get(timeout=20))
            except queue.Empty:
                break
            received.append(last)
            if (last.get("type") == "agent_end") if runs else (last.get("type") == "response" and last.get("command") == command["type"]):
                break
    # The title comes one timer tick after a session starts: read what is still on its way.
    while True:
        try:
            received.append(json.loads(lines.get(timeout=1)))
        except queue.Empty:
            break
    proc.terminate()
    proc.wait(timeout=10)
    return received


def notes(received: list[dict]) -> list[str]:
    return [m["message"] for m in received if m.get("method") == "notify"]


def title(received: list[dict]) -> str:
    titles = [m["title"] for m in received if m.get("method") == "setTitle"]
    return titles[-1] if titles else ""


def saved(received: list[dict]) -> tuple[str, list[str]]:
    """The saved session's folder and its user messages."""
    state = next((m["data"] for m in received if m.get("command") == "get_state"), {})
    file = Path(state.get("sessionFile", "/nonexistent"))
    if not file.exists():
        return "", []
    entries = [json.loads(line) for line in file.read_text().splitlines()]
    users = ["".join(part.get("text", "") for part in e["message"]["content"])
             for e in entries if e["type"] == "message" and e["message"]["role"] == "user"]
    return entries[0].get("cwd", ""), users


results = []


def check(case: str, condition: bool, text) -> None:
    print(f"PASS {case}" if condition else f"FAIL {case}: got {str(text)[:300]!r}")
    results.append(condition)


got = session([])
check("W1 start note and title", START.format("work") in notes(got) and title(got) == "π - ~/work", (notes(got), title(got)))

named = next(m["data"]["sessionFile"] for m in session([{"type": "set_session_name", "name": "mills"},
                                                       {"type": "prompt", "message": "hello"}]) if m.get("command") == "get_state")
got = session([], ("--session", named))
check("W2 title of a named session", title(got) == "π - mills - ~/work", title(got))

got = session([{"type": "prompt", "message": "/workspace"}])
check("W3 /workspace shows the workspace", "Workspace: ~/work" in notes(got), notes(got))

got = session([{"type": "prompt", "message": "/workspace nowhere"}])
check("W4 not a folder", "Not a folder: ~/work/nowhere" in notes(got), notes(got))

got = session([{"type": "prompt", "message": "/workspace ../other"}])
folder, users = saved(got)
check("W5 new session moves", START.format("other") in notes(got) and title(got) == "π - ~/other"
      and folder == str(home / "other") and users == ["Working in ~/other."], (notes(got), title(got), folder, users))

got = session([{"type": "prompt", "message": "hello"}, {"type": "prompt", "message": "/workspace ~/other"}])
folder, users = saved(got)
check("W6 conversation moves along", START.format("other") in notes(got) and folder == str(home / "other")
      and users == ["hello"], (notes(got), folder, users))

got = session([{"type": "prompt", "message": "/workspace ../other"}, {"type": "prompt", "message": "hello"}])
folder, users = saved(got)
check("W7 the moved session takes prompts", any(m.get("type") == "agent_end" for m in got)
      and folder == str(home / "other") and users == ["Working in ~/other.", "hello"], (folder, users))

shutil.rmtree(home)
sys.exit(0 if all(results) else 1)
