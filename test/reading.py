"""Exercise keyboard navigation and transcript search against Pi's real fullscreen output.

Check both redrawn text and Pi's final terminal cursor position in each frame.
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
	 "-e", str(ROOT / "extensions/navigation.ts"), "-e", str(ROOT / "extensions/resources.ts"), "-e", str(ROOT / "extensions/help.ts"), "-e", str(ROOT / "test/reading-model.ts"),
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


def plain(text):
	return re.sub(r"\x1b\[[\d;]*m|\x1b\]8;;\x07", "", text)


def lines_in(text):
	return {int(x) for x in re.findall(r"line (\d{3})", plain(text))}


def cursor(text):
	positions = re.findall(r"\x1b\[(\d+);(\d+)H\x1b\[\?25[hl]", text)
	return tuple(map(int, positions[-1])) if positions else (-1, -1)


def press(keys):
	send(keys)
	return pull(.25)


up, down, right, left = ("\x1b[" + direction for direction in "ABCD")


try:
	startup = wait_for(r"sessions 1")
	check("P1 footer starts with prompt mode and lowercase session count", "prompt" in startup and "sessions 1" in startup and "ram " in startup
	      and "cpu " in startup and "RAM" not in startup and "CPU" not in startup and "VRAM" not in startup, startup)
	send("go\r")
	wait_for(r"line 120", 15)
	draft = cursor(press("draft-alpha"))
	insertion = cursor(press(left))
	check("P2 prompt arrow moves the insertion point", insertion == (draft[0], draft[1] - 1))
	nav = press("\x1bv")
	last, col = cursor(nav)
	check("P3 Alt+V puts the cursor in the transcript", "navigate · sessions 1" in plain(nav) and 0 < last < draft[0], nav)
	check("P4 right moves a character", cursor(press(right)) == (last, col + 1))
	check("P5 left moves back", cursor(press(left)) == (last, col))
	check("P5a up reaches the last numbered line", 120 in lines_in(press(up)))
	end = cursor(press("\x1b[F"))
	short = cursor(press(down))
	check("P5b down reaches the final row; up restores the column", short[0] == last and short[1] < end[1] and cursor(press(up)) == end)
	term.setwinsize(22, 68)
	narrow = pull(.4)
	term.setwinsize(32, 110)
	check("resize keeps the cursor on the same character", cursor(narrow) == (end[0] - 10, end[1]) and cursor(pull(.4)) == end, narrow)
	press("k\x1b[F")
	accent = press("h")
	wide = press(left)
	check("P5c combining and wide characters stay intact", "\x1b[7me\u0301" in accent and "\x1b[7m界" in wide and cursor(press("l"))[1] == cursor(wide)[1] + 2, wide)
	check("P5d Alt+V restores the draft cursor", cursor(press("\x1bv")) == insertion)
	check("P5e Alt+V restores the transcript cursor", cursor(press("\x1bv")) == cursor(accent))
	press("\x7f\r\x1b[200~discard\x1b[201~")
	top = press("gg")
	check("P5f gg reaches the first row", 1 in lines_in(top) and cursor(top)[0] == 1, top)
	edge = press("j" * last)
	check("P5g moving past the viewport scrolls it", cursor(edge)[0] == last and max(lines_in(edge), default=0) > max(lines_in(top), default=0), edge)
	press("gg")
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
	bottom = press("G")
	check("P10 G reaches the last row", 120 in lines_in(bottom) and cursor(bottom)[0] == last, bottom)
	check("P10a PageUp and PageDown move the viewport", 95 in lines_in(press("\x1b[5~")) and 120 in lines_in(press("\x1b[6~")))
	search = press("/Ndle")
	check("P11 fuzzy popup has count, previews and its own cursor", "│ search: Ndle" in plain(search) and "1/2 matches" in search and {11, 95} <= lines_in(search) and 0 < cursor(search)[0] < last, search)
	chosen = press(down)
	check("P11a choose a result without jumping", "2/2 matches" in chosen and 86 not in lines_in(chosen) and "1/2 matches" in press(up))
	press(down)
	accepted = press("\r")
	check("P12 Enter jumps to the chosen line and highlights it", "line 095 needle" in plain(accepted) and "\x1b[7mn" in accepted and "\x1b[1;4m" in accepted, accepted)
	check("P13 n wraps to the first result", 11 in lines_in(press("n")))
	previous = press("N")
	check("P14 N wraps back to the previous result", 95 in lines_in(previous))
	escaped = press("\x1b")
	check("P15 Esc returns to prompt at the original insertion point", "prompt" in escaped and cursor(escaped) == insertion, escaped)
	typed = press("x")
	check("P16 draft unchanged by reading, paste, Enter or search", "draft-alphxa" in plain(typed), typed)
	press("\x1b[F\x15")
	direct = press("\x1b/needle")
	check("P17 Alt+/ opens search directly", "│ search: needle" in plain(direct) and "1/2 matches" in direct, direct)
	check("P18 no hits and backspace update results", "no matches" in press("z") and "1/2 matches" in press("\x7f"))
	cancelled = press("\x1b")
	check("P19 cancel leaves the position unchanged", "prompt" in cancelled and cursor(press("\x1bv")) == cursor(previous))
	press("\x1b")
	send("/help\r")
	help_open = wait_for(r"pi-loadout help", 4)
	check("P20 /help opens the concise manual", bool(help_open) and "/detach" in help_open and "alt+v" in help_open, help_open)
	send("\x1b")
	time.sleep(.2)
	send("after-help")
	check("P21 Esc closes help and returns to prompt", "after-help" in pull(.5))
finally:
	term.close(force=True)
	shutil.rmtree(tmp)

raise SystemExit(0 if all(results) else 1)
