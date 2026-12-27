"""Exercise keyboard navigation and transcript search against Pi's real fullscreen output.

The terminal stream is inspected directly: fullscreen scrolling redraws the rows that
enter the viewport, so each action must emit the expected transcript marker.
Run from the repository root: python3 test/reading.py
"""

import json
import os
from pathlib import Path
import re
import shutil
import tempfile
import time

import pexpect

ROOT = Path(__file__).resolve().parents[1]
tmp = Path(tempfile.mkdtemp())
agent = tmp / "agent"
agent.mkdir()
(agent / "settings.json").write_text(json.dumps({"quietStartup": True, "tuiMode": "fullscreen"}))
env = {**os.environ, "HOME": str(tmp), "PI_CODING_AGENT_DIR": str(agent), "PI_OFFLINE": "1", "TERM": "xterm-256color", "LANG": "C.UTF-8"}
env.pop("PI_LIVE", None)
term = pexpect.spawn(
	shutil.which("pi"),
	["--no-session", "--no-mcp", "--no-context-files", "--no-skills", "--no-prompt-templates", "--no-themes",
	 "-e", str(ROOT / "extensions/navigation.ts"), "-e", str(ROOT / "extensions/resources.ts"), "-e", str(ROOT / "test/reading-model.ts"),
	 "--model", "reading/model"],
	cwd=str(tmp), env=env, dimensions=(32, 110), timeout=12, encoding="utf-8", codec_errors="replace",
)
results = []


def pull(seconds=0.5):
	out = ""
	end = time.monotonic() + seconds
	while time.monotonic() < end:
		try:
			chunk = term.read_nonblocking(65536, timeout=0.06)
			if chunk:
				out += chunk
		except pexpect.TIMEOUT:
			continue
	return out


def wait_for(pattern, seconds=12):
	"""Return all bytes since now once pattern appears, or '' if it never does."""
	out = ""
	end = time.monotonic() + seconds
	while time.monotonic() < end:
		try:
			chunk = term.read_nonblocking(65536, timeout=0.08)
			if chunk:
				out += chunk
				if re.search(pattern, out):
					return out
		except pexpect.TIMEOUT:
			continue
	return ""


def send(keys):
	term.send(keys)


def check(name, condition, detail=""):
	print(("PASS " if condition else "FAIL ") + name + (f": {detail[:400]!r}" if not condition else ""))
	results.append(condition)


def lines_in(text):
	return {int(x) for x in re.findall(r"line (\d{3})", text)}


try:
	startup = wait_for(r"sessions 1")
	check("P1 footer shows lowercase session count", "sessions 1" in startup and "ram " in startup
	      and "cpu " in startup and "RAM" not in startup and "CPU" not in startup and "VRAM" not in startup, startup)
	send("go\r")
	wait_for(r"line 120", 15)
	send("draft-alpha")
	pull(.25)
	send("\x1bv")
	nav = pull(.5)
	check("P2 Alt+V enters navigation with indicator", "nav" in nav, nav)
	send("gg")
	top = pull(.5)
	check("P3 gg scrolls to beginning", 1 in lines_in(top), top)
	send("j")
	down = pull(.5)
	check("P4 j scrolls one line", 2 in lines_in(down), down)
	send("k")
	up = pull(.5)
	check("P5 k returns one line", 1 in lines_in(up), up)
	send("\x04")
	half = pull(.5)
	check("P6 Ctrl+D scrolls half a page", len(lines_in(half)) > 0 and min(lines_in(half)) > 1 and max(lines_in(half)) < 120, half)
	send("\x15")
	check("P7 Ctrl+U returns to beginning", 1 in lines_in(pull(.5)))
	send("\x06")
	page = pull(.5)
	check("P8 Ctrl+F scrolls one page", len(lines_in(page)) > 0 and min(lines_in(page)) > 1 and max(lines_in(page)) < 120, page)
	send("\x02")
	check("P9 Ctrl+B returns to beginning", 1 in lines_in(pull(.5)))
	send("G")
	bottom = pull(.5)
	check("P10 G scrolls to end", 120 in lines_in(bottom), bottom)
	send("gg")
	pull(.5)
	send("/")
	send("needle")
	search = wait_for(r"search needle")
	check("P11 / opens search and shows the query in the footer", bool(search), search)
	send("\r")
	accepted = pull(.4)
	check("P12 Enter accepts search and returns to navigation", "nav" in accepted and "search needle" not in accepted, accepted)
	send("n")
	next_match = wait_for(r"line 095", 4)
	check("P13 n selects the next match", bool(next_match), next_match)
	send("N")
	prev_match = wait_for(r"line 011", 4)
	check("P14 N selects the previous match", bool(prev_match), prev_match)
	send("\x1b")
	escaped = pull(.5)
	check("P15 Esc clears search and leaves navigation", "nav" not in escaped and "sessions 1" in escaped, escaped)
	send("x")
	timed = pull(.5)
	check("P16 typing resumes in the editor with the draft intact", "draft-alphax" in timed, timed)
	send("\x15")
	pull(.2)
	send("\x1b/")
	send("needle")
	direct = pull(.6)
	check("P17 Alt+/ opens search directly", "search needle" in direct, direct)
	send("\r")
	send("n")
	check("P18 direct search accepts with Enter and n navigates", 95 in lines_in(wait_for(r"line 095", 4)))
	send("\x1b")
	check("P19 Esc leaves direct search", "nav" not in pull(.4))
finally:
	term.close(force=True)
	shutil.rmtree(tmp)

raise SystemExit(0 if all(results) else 1)
