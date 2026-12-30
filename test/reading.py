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
# Offline Pi warns in the transcript about each tool it cannot find, and that warning matches the search for "Ndle".
(agent / "bin").mkdir()
for tool in ("fd", "rg"):
	(agent / "bin" / tool).write_text("#!/bin/sh\n")
	(agent / "bin" / tool).chmod(0o755)
(agent / "settings.json").write_text(json.dumps({"quietStartup": True, "tuiMode": "fullscreen"}))
env = {**os.environ, "HOME": str(tmp), "PI_CODING_AGENT_DIR": str(agent), "PI_OFFLINE": "1", "TERM": "xterm-256color", "LANG": "C.UTF-8"}
env.pop("PI_LIVE", None)
clipboard = tmp / "clipboard"
env["READING_CLIPBOARD"] = str(clipboard)
# Exercise Pi's real Ctrl+V and unselected Ctrl+X handlers against a private clipboard.
env.pop("DISPLAY", None)
env["WAYLAND_DISPLAY"] = "reading-test"
env["PATH"] = str(agent / "bin") + os.pathsep + env["PATH"]
for name, action in {
	"wl-paste": 'if [ "$1" = --list-types ]; then echo text/plain; else dd if="$READING_CLIPBOARD" status=none; fi',
	"wl-copy": 'dd of="$READING_CLIPBOARD" status=none',
}.items():
	tool = agent / "bin" / name
	tool.write_text("#!/bin/sh\n" + action + "\n")
	tool.chmod(0o755)
log = tmp / "prompts.jsonl"
env["READING_LOG"] = str(log)
term = pexpect.spawn(
	shutil.which("pi"),
	["--no-session", "--no-mcp", "--no-context-files", "--no-skills", "--prompt-template", str(ROOT / "prompts/review.md"), "--no-themes",
	 "-e", str(ROOT / "extensions/navigation.ts"), "-e", str(ROOT / "extensions/resources.ts"), "-e", str(ROOT / "extensions/switch.ts"),
	 "-e", str(ROOT / "extensions/help.ts"), "-e", str(ROOT / "test/reading-model.ts"),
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


def boxed(text):
	"""True when both edges of a popup's box are drawn in one theme colour, not the terminal's default."""
	edges = [re.search(r"(\x1b\[38;[\d;]+m)" + edge, text) for edge in ("┌─+┐", "└─+┘")]
	return all(edges) and edges[0][1] == edges[1][1]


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
shift_up, shift_down, shift_right, shift_left, shift_home, shift_end = ("\x1b[1;2" + direction for direction in "ABCDHF")


def yank(keys):
	clipboard.unlink(missing_ok=True)
	press(keys)
	return clipboard.read_text() if clipboard.exists() else None


def copied(keys):
	return yank(keys + "y")


try:
	startup = wait_for(r"sessions 1")
	check("fresh session shows prompt and command keys", "i prompt (insert) · esc normal · / command" in plain(startup), startup)
	check("P1 normal window starts without a footer mode label", "normal" in startup and f"sessions 1 · {tmp.name} · diff" in plain(startup) and "normal · sessions" not in startup, startup)
	check("interactive footer omits RAM and CPU", not re.search(r" · (ram|cpu) ", plain(startup)), startup)
	for via, keys in [("Alt+S", "\x1bs"), ("click", "\x1b[<0;5;32M\x1b[<0;5;32m")]:
		picker = press(keys)
		check(f"{via}: standalone sessions 1 lists just this Pi", "sessions 1  history" in picker and "▶ current" in picker and "+ new session" not in picker and "detach" not in picker, picker)
		check(f"{via}: the session picker has a border", boxed(picker), picker)
		if via == "Alt+S":
			history = press("\t")
			check("standalone history is still accessible", "no saved sessions" in history, history)
			check("tab returns to the current session", "▶ current" in press("\t"))
		press("\r")
	suggest = press("/he")
	check("slash suggestions identify local commands", "help" in plain(suggest) and "local ·" in plain(suggest) and "normal" in plain(suggest), suggest)
	completed = press("\t")
	check("Tab completes without running", "/help" in plain(completed) and "pi-loadout help" not in plain(completed), completed)
	press("\x1b")
	press("/h")
	selected = press(down)
	check("Down selects help", "→ help" in plain(selected), selected)
	check("Enter runs the selected command instead of /h", "pi-loadout help" in plain(press("\r")))
	press("\x1b")
	review = press("/review")
	check("fresh slash replaces the old draft and labels agent prompts", "/review" in plain(review) and "agent ·" in plain(review), review)
	press("\x1b")
	check("one Esc exits suggestions; i enters insert", "insert" in plain(press("i")))
	press("\x1b")
	press("/")
	check("up after / restores the previous draft", "/review" in plain(press(up)))
	press("\x1b")
	press("!echo ")
	press("\x1b")
	check("slash never appends to an unfinished shell command", "pi-loadout help" in plain(press("/help\r")))
	press("\x1b")
	press("/")
	check("Enter ignores stale suggestions when typing fast", "pi-loadout help" in plain(press("help\r")))
	press("\x1b")
	press("i")
	send("go\r")
	wait_for(r"line 120", 15)
	normal = press("\x1b")
	last, col = cursor(normal)
	check("P3 Esc enters normal mode with a transcript cursor", "normal" in plain(normal) and 0 < last < 30, normal)
	check("the cursor starts at the top of a new reply", 1 in lines_in(normal) and 120 not in lines_in(normal), normal)
	press("i")
	draft = cursor(press("draft-alpha"))
	insertion = cursor(press(left))
	check("P2 prompt arrow moves the insertion point", insertion == (draft[0], draft[1] - 1))
	press("\x1b")
	cmd = press("/mod")
	check("command window replaces the prompt window", "/mod" in plain(cmd) and "draft-alpha" not in plain(cmd), cmd)
	check("Esc closes command entry preserving command", "/mod" in plain(press("\x1b")))
	inserted = press("i")
	check("i switches to the prompt window preserving draft and cursor", "insert" in plain(inserted) and "draft-alpha" in plain(inserted) and cursor(inserted) == insertion, inserted)
	returned = press("\x1b")
	check("Esc returns to command window preserving command", "normal" in plain(returned) and "/mod" in plain(returned), returned)
	check("! starts a fresh shell command", "!echo ab" in plain(press("!echo ab")))
	press(left)
	press("\x1b")
	press("i")
	press("\x1b")
	press("/")
	press(up)
	check("command recall restores the insertion point", "!echo axb" in plain(press("x")))
	press("\x1b[F\x15")
	press("\x1b")
	press("G")
	last, col = cursor(press("0"))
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
	check("shift+left copies one wide character", copied(shift_left) == "界")
	check("shift+right copies one wide character", copied(shift_right) == "界")
	check("v includes both ends across graphemes", copied("vh") == "界e\u0301")
	check("v toggles selection off", copied("vv") is None)
	press("\x1b")  # Cancel the resulting bare y before the next movement.
	press("l")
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
	kitty_G, kitty_V = "\x1b[103:71;2u", "\x1b[118:86;2u"
	check("shifted letters work in terminals with the Kitty protocol", "line 120" in (copied("gg" + kitty_V + kitty_G) or ""))
	press("G")
	check("P10a PageUp and PageDown move the viewport", 95 in lines_in(press("\x1b[5~")) and 120 in lines_in(press("\x1b[6~")))
	search = press("?Ndle")
	check("P11 fuzzy popup has count, previews and its own cursor", "search: Ndle" in plain(search) and "1/2 matches" in search and {11, 95} <= lines_in(search) and 0 < cursor(search)[0] < last, search)
	check("the search popup has a border", boxed(search), search)
	chosen = press(down)
	check("P11a choose a result without jumping", "2/2 matches" in chosen and 86 not in lines_in(chosen) and "1/2 matches" in press(up))
	check("PageDown in search selects a result without moving the viewport", "2/2 matches" in press("\x1b[6~"))
	accepted = press("\r")
	check("P12 Enter jumps to the chosen line and highlights it", "line 095 needle" in plain(accepted) and "\x1b[7mn" in accepted and "\x1b[1;4m" in accepted, accepted)
	check("P13 n wraps to the first result", 11 in lines_in(press("n")))
	previous = press("N")
	check("P14 N wraps back to the previous result", 95 in lines_in(previous))
	check("shift+end copies through the final character", copied(shift_end) == "needle")
	check("shift+home from the end copies the full line", (copied(shift_home) or "").strip() == "line 095 needle")
	check("shift+down spans rows", "line 095 needle" in (copied(shift_down) or ""))
	check("shift+up spans rows in reverse", "line 095 needle" in (copied(shift_up) or ""))
	press("nN")
	visual = press("vll")
	check("selection is visibly highlighted", "\x1b[7m" in visual, visual)
	press("hh")
	press("\x1b")
	check("Esc cleared selection", copied("") is None)
	press("\x1b")  # With no selection, y starts a copy command. Esc cancels it.
	escaped = press("i")
	check("P15 i enters insert prompt at the original insertion point", "insert" in escaped and cursor(escaped) == insertion, escaped)
	typed = press("x")
	check("P16 draft unchanged by reading, paste, Enter or search", "draft-alphxa" in plain(typed), typed)
	press("\x1b[F\x15")
	press("\x1b")
	direct = press("\x1b/needle")
	check("P17 Alt+/ opens search from normal", "search: needle" in plain(direct) and "1/2 matches" in direct, direct)
	check("P18 no hits and backspace update results", "no matches" in press("z") and "1/2 matches" in press("\x7f"))
	cancelled = press("\x1b")
	check("P19 cancel leaves normal position unchanged", cursor(cancelled) == cursor(previous), cancelled)
	press("G")
	append = "\x1bt"  # The offline fixture appends output on demand.
	followed = press(append)
	check("last line follows new output", "incoming 1" in plain(followed) and cursor(followed)[0] == last, followed)
	pinned = cursor(press(up))
	paused = press(append)
	check("one line up pins both cursor and viewport", "incoming 2" not in plain(paused) and cursor(paused) == pinned, paused)
	files = press("/files\r")
	check("/files opens over the paused transcript", f"files · {tmp.name}" in plain(files))
	check("the viewer has a border", boxed(files), files)
	closed = press("\x1b")
	check("closing the viewer keeps the transcript pinned", cursor(closed) == pinned and "incoming 2" not in plain(closed), closed)
	check("G reveals skipped output", "incoming 2" in plain(press("G")))
	press("v")
	check("visual selection at the bottom pauses following", "incoming 3" not in plain(press(append)))
	press("vG")
	check("G resumes following", "incoming 4" in plain(press(append)))
	press(up)
	press(down)
	check("moving back to the final line also resumes following", "incoming 5" in plain(press(append)))
	for start in ["gg", up]:
		press(start)
		jump = press("\x1b[1;5F")
		check(f"Ctrl+End from {start!r} lands on the final line", cursor(jump)[0] == last, jump)
	check("Ctrl+End resumes following", "incoming 6" in plain(press(append)))
	send("/help\r")
	# The title and the sessions section can arrive in different terminal reads.
	help_open = wait_for(r"pi-loadout help[\s\S]*?/detach", 4)
	check("P20 /help opens the concise manual", bool(help_open) and "/detach" in help_open and "alt+v" in help_open, help_open)
	help_end = press("\x1b[6~")
	check("PageDown reveals the last help entry", "footer: sessions N" in plain(help_end))
	press("\x1b")
	help_box = press("/help\r")
	check("/help has a border", boxed(help_box), help_box)
	press("\x1b")
	check("P21 Esc closes help and returns to normal", "/name" in plain(press("/name")))
	press(" MixedCase\r")
	check("/mod highlights model", "→ model" in plain(press("/mod")))
	send("\r")
	model = wait_for(r"Model Name", 3) or pull(.3)
	check("Enter on /mod opens the model picker", "Model Name" in plain(model) and "reading" in plain(model), model)
	press("\x1b")
	check("session picker shows the new name", "MixedCase" in plain(press("/sessions\r")))
	press("\x1b")
	check("standalone /live-new is local", "bare pi" in plain(press("/live-new\r")))
	press("/zzzzzz")
	check("unknown commands without suggestions stay local", "Unknown command" in plain(press("\r")))
	check("fuzzy match highlights sessions", "→ sessions" in plain(press("/sesions")))
	check("Enter runs the highlighted fuzzy match", "sessions 1  history" in plain(press("\r")))
	press("\x1b")
	check("invalid built-in arguments stay local", "invalid arguments" in plain(press("/quit extra\r")))
	press("iunfinished" + left)
	press("\x1b")
	press("/name Renamed\r")
	press("G")
	shell = press("!printf LOCAL-%s RESULT\r") + pull(.4)
	check("! executes Bash and shows output", "LOCAL-RESULT" in plain(shell), shell)
	check("command history recalls shell command", "!printf LOCAL-" in plain(press("!" + up)))
	press("\x15\x1b")
	check("commands preserve draft and insertion point", "unfinishexd" in plain(press("ix")))
	press("\x1b[F\x15")
	check("prompt history excludes commands", "go" in plain(press(up)))
	press("\x1b[F\x15")
	press("\x1b")
	press("!sleep 5\r")
	check("Ctrl+C interrupts a running shell command", "cancelled" in plain(press("\x03") + pull(.4)))
	press("i")
	check("no local command reached the model", len(log.read_text().splitlines()) == 1, log.read_text())
	for text, submit in [("/help", "\r"), ("!touch prompt-was-executed", "\r"), ("/quit", "\x1b\r")]:
		press(text)
		press(submit)
		messages = json.loads(log.read_text().splitlines()[-1])
		check(f"prompt sends {text} literally", messages[-1]["content"][0]["text"] == text, str(messages))
	check("prompt did not run shell command", not (tmp / "prompt-was-executed").exists())
	check("shell command and output absent from later model context", "LOCAL-" not in log.read_text())

	press("keep-this" + left)
	press("\x1b")
	check("{ stops at the last user prompt", yank("G{yw") == "/")
	check("{ skips the assistant reply", (yank("{yy") or "").strip() == "!touch prompt-was-executed")
	check("} returns to the next user prompt", (yank("}yy") or "").strip() == "/quit")
	check("first prompt from the top", (yank("gg}yy") or "").strip() == "go")
	press("?line 118 call\r")
	check("^ and e include the whole first word", copied("^ve") == "line")
	check("w finds the following word; yw leaves cursor in place", yank("wyw") == "118" and yank("yw") == "118")
	check("b moves to previous word", yank("byw") == "line")
	check("f finds a wide cell, not its second column", copied("f界v") == "界")
	check("yi double quote keeps graphemes intact", yank('yi"') == "a界e\u0301z")
	check("yi( copies inner pair only", yank("yi(") == '"a界e\u0301z"')
	check("f and ; repeat, comma reverses", copied("^f(v;,") == "(" and copied("v;") == "(outer(")
	check("V to v narrows to the cursor", copied("Vv") == "(")
	check("Esc cancels unfinished yi without changing the cursor", yank("yi\x1b") is None and copied("v") == "(")
	check("t stops before the next match", copied("^t(v") == "l")
	check("; skips the adjacent t match", copied(";v") == "r")
	check("T and F search backwards", copied("$T(v") == '"' and copied("F(v") == "(")
	check("symbol run counts as one word", yank("f:yw") == "::")
	check("w crosses line boundaries", yank("$wyw") == "line")
	check("visual o swaps ends before extending", copied("^wveoh") == " 119")
	check("V selects complete lines backwards", [s.strip() for s in (copied("Vk") or "").splitlines()] == ['line 118 call(outer("a界e\u0301z"), std::cout)', 'line 119 a界e\u0301z'])
	check("no delimiters leaves clipboard alone", yank('jyi"') is None)
	press("f\x1b")
	check("reading commands never edit the hidden draft", "keep-thixs" in plain(press("ix")))

	select_all, copy, cut, paste, undo = "\x01", "\x03", "\x18", "\x16", "\x1b[45;5u"
	word_left, word_right = "\x1b[1;6D", "\x1b[1;6C"
	home, end = "\x1b[H", "\x1b[F"
	check("Ctrl+A and Ctrl+C copy the draft", yank(select_all + copy) == "keep-thixs")
	press("one two")
	marked = press(word_left)
	check("word selection is visible", "\x1b[7mtwo\x1b[27m" in marked, marked)
	check("Ctrl+Shift+Left selects word", yank(copy) == "two")
	blocked = clipboard.with_suffix(".blocked")
	blocked.touch()
	press(cut)
	blocked.unlink()
	check("failed cut keeps the selected text", yank(copy) == "two")
	check("Ctrl+X cuts selection", yank(cut) == "two")
	press(paste)
	check("Ctrl+V restores the cut word", yank(select_all + copy) == "one two")
	check("Ctrl+Shift+Right from start selects first word", yank(home + word_right + copy) == "one")
	clipboard.write_text("three")
	press(paste)
	check("Ctrl+V replaces selection", yank(select_all + copy) == "three two")
	check("undo restores replaced text in one step", yank(undo + select_all + copy) == "one two")
	check("Shift+Home selects back to start", yank(end + left + shift_home + copy) == "one tw")
	check("Shift+End selects to end", yank(home + right + shift_end + copy) == "ne two")
	check("Backspace removes only selection", yank("\x7f" + select_all + copy) == "o")
	press("a界e\u0301z")
	check("Shift+Left selects whole graphemes", yank(left + shift_left * 2 + copy) == "界e\u0301")
	check("Shift+Right shrinks selection", yank(shift_right + copy) == "e\u0301")
	check("Delete removes selected grapheme", yank("\x1b[3~" + select_all + copy) == "a界z")
	press("\x1b[200~first\nsecond\x1b[201~")
	check("Shift+Up spans logical lines", yank(shift_up + copy) == "\nsecond")
	check("Shift+Down spans logical lines", yank(left + shift_down + copy) == "\nsecon")
	check("Ctrl+A preserves newline", yank(select_all + copy) == "first\nsecond")
	check("multiline replacement joins the unselected text", yank(home + shift_left + "-" + select_all + copy) == "first-second")
	check("undo joins the selection and replacement in one edit", yank(undo + select_all + copy) == "first\nsecond")
	press("\x1b[200~" + "X" * 1050 + "\x1b[201~")
	check("copy expands a collapsed paste", yank(shift_left + copy) == "X" * 1050)
	check("undo terminal paste restores multiline draft", yank(undo + select_all + copy) == "first\nsecond")
	press("wrapped " * 20)
	check("Shift+Up on wrapped input stays in draft", (yank(shift_up + copy) or "").startswith("wrapped "))
	check("selection survives wrap without fake newlines", yank(select_all + copy) == "wrapped " * 20)
	check("Ctrl+Y restores text deleted with Ctrl+K", yank(home + "\x0b" + "\x19" + select_all + copy) == "wrapped " * 20)
	check("Esc returns directly to normal with a selection", "normal" in plain(press("\x1b")))
	check("return to insert clears selection, not the draft", yank("i!" + select_all + copy) == "wrapped " * 20 + "!")
	check("unselected Ctrl+X copies the last reply", (yank(right + cut) or "").startswith("reply "))
	press(copy)
	check("unselected Ctrl+C still clears input", yank("fresh" + select_all + copy) == "fresh")

	press("\x1b")
	press("gg")
	kept = cursor(press("j"))
	check("the cursor keeps its place without a new prompt", cursor(press("i") + press("\x1b")) == kept)
	reply = r"reply \d+"
	sent = press("i" + select_all + "next\r")
	check("sending a prompt scrolls to the end", re.search(reply, plain(sent)), sent)
	bells = lambda text: re.sub(r"\x1b[\]_][^\x07\x1b]*(\x07|\x1b\\)", "", text).count("\x07")
	check("Pi rings once when the reply is complete", bells(sent) == 1, sent)
	press("\x1b")
	check("opening the session picker does not ring", bells(press("\x1bs") + press("\x1b")) == 0)
	first = yank("yy") or ""
	check("a prompt moves the cursor to its reply", re.fullmatch(reply, first.strip()), first)
	press("gg")
	press("inext\r\x1b")
	second = yank("yy") or ""
	check("Esc before the reply still leads to it", re.fullmatch(reply, second.strip()) and second != first, second)
	press("gg")
	press("/review\r")
	third = yank("yy") or ""
	check("a prompt template from normal mode does the same", re.fullmatch(reply, third.strip()) and third != second, third)
	press("islow\r")
	press("queued\x1b\r")
	press("\x1b")
	press("gg")
	reading = yank("jyy") or ""
	pull(1.2)
	check("replies do not move a cursor in use", reading.strip() == "go" and yank("yy") == reading, reading)
	check("the queued prompt was answered meanwhile", "queued" in log.read_text().splitlines()[-1])
finally:
	term.close(force=True)
	shutil.rmtree(tmp)

raise SystemExit(0 if all(results) else 1)
