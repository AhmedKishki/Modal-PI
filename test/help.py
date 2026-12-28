"""Test /help in RPC mode: one concise manual notification covering pi-loadout features.

Run from the repository root: python3 test/help.py
"""

import json
import os
import queue
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
tmp = Path(tempfile.mkdtemp())
agent = tmp / "agent"
agent.mkdir()
(agent / "settings.json").write_text(json.dumps({"quietStartup": True}))
env = {**os.environ, "HOME": str(tmp), "PI_AGENT_DIR": str(agent), "PI_CODING_AGENT_DIR": str(agent), "PI_OFFLINE": "1"}
proc = subprocess.Popen(
	[shutil.which("pi"), "--mode", "rpc", "--no-session", "--no-mcp", "--no-context-files", "--no-skills",
	 "--no-prompt-templates", "--no-themes", "-e", str(ROOT / "extensions/help.ts"), "-e", str(ROOT / "test/scripted-model.ts"),
	 "--model", "scripted/model"],
	cwd=str(tmp), env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
)
lines = queue.Queue()
threading.Thread(target=lambda: [lines.put(line) for line in proc.stdout], daemon=True).start()
notices = []
try:
	proc.stdin.write(json.dumps({"type": "prompt", "message": "/help"}) + "\n")
	proc.stdin.flush()
	while True:
		try:
			message = json.loads(lines.get(timeout=5))
		except queue.Empty:
			break
		if message.get("method") == "notify":
			notices.append(message.get("message", ""))
		if message.get("type") == "response" and message.get("command") == "prompt":
			break
finally:
	proc.terminate()
	proc.wait(timeout=10)
	shutil.rmtree(tmp)

manual = "\n".join(notices)
required = ["alt+v", "normal", "insert", "sessions", "alt+s", "/attach", "/detach", "/workspace", "/files", "/diff", "/commit", "web_search", "pdf_reader", "subagent", "/personality", "/contract"]
missing = [item for item in required if item not in manual]
print("PASS /help lists pi-loadout features" if not missing else f"FAIL missing {missing}")
raise SystemExit(0 if not missing else 1)
