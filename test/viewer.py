"""Exercise the read-only footer controls against fullscreen Pi and an isolated Git index."""

import base64
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time

import pexpect

ROOT = Path(__file__).resolve().parents[1]
ESC = "\x1b"


def click(x, y=32):
    return f"{ESC}[<0;{x};{y}M{ESC}[<0;{x};{y}m"


def plain(data):
    return re.sub(r"\x1b\[[\d;?]*[A-Za-z]|\x1b\][^\x07]*\x07", "", data)


def frame(keys="", until=None, timeout=4):
    if keys:
        term.send(keys)
    output = ""
    end = time.monotonic() + (timeout if until else .24)
    while time.monotonic() < end:
        try:
            output += term.read_nonblocking(65536, timeout=.08)
        except pexpect.TIMEOUT:
            if until and until in plain(output):
                break
    if until:
        assert until in plain(output), (keys, until, " ".join(plain(output).split())[-800:])
    return output


def git(*args):
    subprocess.run(["git", *args], cwd=work, env=env, check=True)


with tempfile.TemporaryDirectory() as tmp:
    home = Path(tmp)
    work = home / "Example Folder"
    agent = home / "agent"
    sessions = home / "sessions"
    for path in (work, agent, sessions):
        path.mkdir()
    (agent / "settings.json").write_text(json.dumps({"quietStartup": True, "tuiMode": "fullscreen"}))
    # Keep the fake agent busy until the test releases it, without touching the workspace.
    command = 'touch ../running; for i in {1..450}; do test -e ../finish && break; sleep .1; done; touch ../finished'
    env = {**os.environ, "HOME": tmp, "PI_CODING_AGENT_DIR": str(agent), "TERM": "xterm-256color",
           "LANG": "C.UTF-8", "PI_OFFLINE": "1", "GIT_CEILING_DIRECTORIES": tmp,
           "SCRIPTED_CALLS": json.dumps([{"name": "bash", "arguments": {"command": command}}])}
    # Capture Pi's headless OSC 52 output inside this PTY, never use the desktop clipboard.
    for key in ("PI_LIVE", "DISPLAY", "WAYLAND_DISPLAY", "TERMUX_VERSION", "NO_COLOR", "COLORTERM"):
        env.pop(key, None)
    args = ["--session-dir", str(sessions), "--no-mcp", "--no-context-files", "--no-skills", "--no-themes", "--model", "scripted/model"]
    for ext in ("extensions/navigation.ts", "extensions/resources.ts", "extensions/switch.ts", "test/scripted-model.ts"):
        args.extend(["-e", str(ROOT / ext)])
    term = pexpect.spawn(shutil.which("pi"), args, cwd=str(work), env=env, dimensions=(32, 110), encoding="utf-8", codec_errors="replace")
    try:
        frame(until="sessions 1 · Example Folder · diff", timeout=12)
        frame("/diff\r", "not a git repository")
        git("init", "-q")
        frame("r", "no changes")
        frame(ESC)
        print("PASS non-Git and clean workspace, refresh")

        folder = work / "sub"
        folder.mkdir()
        source = folder / "Note File.txt"
        source.write_text("seed\nbase-line\n")
        git("add", "--", "sub/Note File.txt")
        source.write_text("seed\nagent-code\n")
        new = work / "zz long.txt"
        new.write_text("a界e\u0301z\n\x1b]52;c;dGVzdA==\x07\n" + "".join(f"private-{i:03}\n" for i in range(3, 46)))
        (work / "image.bin").write_bytes(b"\x00binary")
        (work / ".git/info/exclude").write_text("ignored\n")
        (work / "ignored").write_text("must-not-count\n")
        index = work / ".git/index"
        original = (index.read_bytes(), index.stat().st_mtime_ns)
        footer = frame(until="diff +48 -1", timeout=9)
        assert "\x1b[38;5;2m+48" in footer and "\x1b[38;5;1m-1" in footer, repr(footer[-600:])
        assert not re.search(r" · (ram|cpu) ", plain(footer))
        print("PASS colored totals include both sides of the index and non-ignored untracked text")

        frame("istart\r")
        for _ in range(80):
            if (home / "running").exists():
                break
            time.sleep(.05)
        assert (home / "running").exists()
        frame("draft-ab" + ESC + "[D")
        frame(click(16), "sub/")
        frame(click(14, 4), "Note File.txt")
        frame("\r", "2  agent-code")
        frame(ESC, "files · sub")
        frame(ESC, "files · Example Folder")
        frame("?zzlg", "zz long.txt")
        opened = frame("\r", "a界e\u0301z")
        assert "\x1b]52;c;dGVzdA==" not in opened and "�]52;c;dGVzdA==�" in opened
        copy = frame("lvlhy", "copied")
        assert base64.b64encode("界".encode()).decode() in copy, repr(copy[-500:])
        frame("G", "45  private-045")
        frame("gg", "1  a界e\u0301z")
        frame("?pvt043", "43  private-043")
        frame("\r", "43/45")
        frame("?absent", "no matches")
        frame(ESC, "43/45")
        for _ in range(3):
            frame(ESC)
        frame("x", "draft-axb")
        print("PASS workspace click, directory click, numbered lines, fuzzy search, copy, prompt cursor")

        frame(ESC)
        frame("/diff\r", "diff · Example Folder · +48 -1")
        frame(ESC)
        frame("!unfinished" + ESC + "[D")
        report = frame(click(35), "untracked · zz long.txt")
        for entry in ("staged · sub/Note File.txt", "unstaged · sub/Note File.txt", "+base-line", "-base-line", "+agent-code", "binary file"):
            assert entry in plain(report), entry
        assert "\x1b[38;5;2m+agent-code" in report and "\x1b[38;5;1m-base-line" in report
        assert "\x1b]52;c;dGVzdA==" not in report
        frame("G", "+private-045")
        frame("\r", "45  private-045")
        frame(ESC, "diff · Example Folder")
        new.write_text(new.read_text() + "refreshed\n")
        frame("r", "+refreshed")
        assert not (home / "finished").exists()
        (home / "finish").touch()
        for _ in range(80):
            if (home / "finished").exists():
                break
            time.sleep(.05)
        assert (home / "finished").exists()
        frame("gg", "staged · sub/Note File.txt")
        frame(ESC)
        frame("x", "!unfinishexd")
        frame(ESC)
        print("PASS full diff click, colors, scrolling, file context, refresh, command cursor and concurrent completion")

        frame("/files\r", "files · Example Folder")
        frame(ESC)
        frame("/diff\r", "diff · Example Folder · +49 -1")
        frame(ESC)
        assert (index.read_bytes(), index.stat().st_mtime_ns) == original
        assert source.read_text() == "seed\nagent-code\n" and new.read_text().endswith("refreshed\n")
        transcript = "".join(path.read_text() for path in sessions.rglob("*.jsonl"))
        assert '"done"' in transcript and not any(token in transcript for token in ("/files", "/diff", "private-", "agent-code", "base-line"))
        print("PASS slash commands leave index, source files and transcript untouched")
    finally:
        (home / "finish").touch()
        term.close(force=True)
