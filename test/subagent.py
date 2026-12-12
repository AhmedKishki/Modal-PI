"""End-to-end test of extensions/subagent.ts.

pi runs in print mode with a scripted model (test/scripted-model.ts). In the
session the model calls subagent. In the agent's pi, which has no subagent
tool, the model answers with a JSON report of the model, tools, system prompt
and task it was given (SCRIPTED_AGENT=report). The checks read the session
file, so no model, key or internet is needed.

Run from the repository root: python3 test/subagent.py
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

PI = shutil.which("pi")

tmp = Path(tempfile.mkdtemp())

# The extension reads the agents folder next to it, so the test runs a copy with two more agents.
package = tmp / "package"
shutil.copytree("agents", package / "agents")
(package / "extensions").mkdir()
shutil.copy("extensions/subagent.ts", package / "extensions")
(package / "agents" / "all.md").write_text("---\nname: all\ndescription: Has every tool of the session\n---\nDo the task.\n")
(package / "agents" / "broken.md").write_text("---\nname: broken\ndescription: Reads pages: then answers\n---\nDo the task.\n")
(package / "agents" / "empty.md").write_text("---\nname: empty\ndescription: Empty lines\nmodel:\ntools:\n---\nDo the task.\n")
EXTENSIONS = [str(Path("extensions/web.ts").resolve()), str(package / "extensions" / "subagent.ts"),
              str(Path("test/scripted-model.ts").resolve())]

agent_dir = tmp / "agent"
skill = agent_dir / "skills" / "marker"
skill.mkdir(parents=True)
(skill / "SKILL.md").write_text("---\nname: marker\ndescription: SKILL MARKER\n---\nNothing to do.\n")
# Extensions come from the settings rather than -e, so the agent's pi loads them too.
(agent_dir / "settings.json").write_text(json.dumps({"retry": {"enabled": False}, "extensions": EXTENSIONS}))
runs = 0


def run(calls: list, pi_args: tuple = (), agent: str = "report", env: dict | None = None,
        model: tuple = ("--model", "scripted/model")) -> tuple[list[dict], str]:
    """Run pi with the scripted model making these tool calls; return the session's entries and pi's stderr."""
    global runs
    runs += 1
    folder = tmp / f"run{runs}"
    folder.mkdir()
    (folder / "AGENTS.md").write_text("CONTEXT MARKER\n")
    done = subprocess.run(
        [PI, *model, *pi_args, "-p", "go"],
        cwd=folder, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=120,
        env={**os.environ, "PI_CODING_AGENT_DIR": str(agent_dir), "PI_OFFLINE": "1",
             "SCRIPTED_CALLS": json.dumps(calls), "SCRIPTED_AGENT": agent, **(env or {})},
    )
    for file in (agent_dir / "sessions").glob("*/*.jsonl"):
        entries = [json.loads(line) for line in file.read_text().splitlines()]
        if entries[0].get("cwd") == str(folder):
            return entries, done.stderr
    return [], done.stderr


def messages(entries: list[dict], role: str) -> list[dict]:
    return [e["message"] for e in entries if e["type"] == "message" and e["message"]["role"] == role]


def system_text(entries: list[dict]) -> str:
    return "\n".join(str(value) for message in messages(entries, "system")
                     for value in [message.get("content")] + list((message.get("sections") or {}).values()))


def tool_result(entries: list[dict]) -> tuple[str, bool]:
    results = messages(entries, "toolResult")
    if not results:
        return "", False
    return "".join(part.get("text", "") for part in results[0]["content"]), results[0]["isError"]


def subagent(agent: str, task: str, pi_args: tuple = (), mode: str = "report", **options) -> tuple[str, bool]:
    """Let the scripted model call subagent once; return the tool result's text and its error flag."""
    entries, _ = run([{"name": "subagent", "arguments": {"agent": agent, "task": task}}], pi_args, mode, **options)
    return tool_result(entries)


def report(text: str) -> dict:
    """The agent's JSON report, after the "<agent> #<n>: " that starts every answer."""
    try:
        return json.loads(text.split(": ", 1)[1])
    except (IndexError, json.JSONDecodeError):
        return {}


results = []


def check(case: str, condition: bool, text: str) -> None:
    print(f"PASS {case}" if condition else f"FAIL {case}: got {text[:300]!r}")
    results.append(condition)


entries, stderr = run([{"name": "subagent", "arguments": {"agent": "web", "task": "old mills"}}])
text, error = tool_result(entries)
got = report(text)
check("A1 web agent runs, numbered", not error and text.startswith("web #1: ") and got != {}, text)
check("A2 web agent gets its tools", got.get("tools") == ["web_fetch", "web_search"], text)
check("A3 web agent gets its instructions", "Answer the task from the web." in got.get("system", ""), text)
check("A4 task", got.get("task") == "Task: old mills", text)
check("A5 session's model", got.get("model") == "scripted/model", text)
check("A6 broken agent file skipped with a warning", "agents/broken.md" in stderr, stderr)

text, error = subagent("web", "old mills", ("--tools", "subagent,web_fetch"))
check("B tools off in the session stay off", not error and report(text).get("tools") == ["web_fetch"], text)

text, error = subagent("nope", "old mills")
check("C unknown agent", error and 'Unknown agent "nope"' in text and "web" in text and "broken" not in text, text)

text, error = subagent("web", "old mills", mode="fail")
check("D agent fails", error and text == "web #1 failed: agent failed", text)

entries, _ = run([{"name": "subagent", "arguments": {"agent": "web", "task": "old mills"}}] * 2)
answers = ["".join(part.get("text", "") for part in m["content"]) for m in messages(entries, "toolResult")]
check("N1 calls numbered in turn", len(answers) == 2 and answers[0].startswith("web #1: ")
      and answers[1].startswith("web #2: "), json.dumps([a[:20] for a in answers]))

entries, _ = run([])
declared = {tool["name"]: tool["description"]
            for message in messages(entries, "system") for tool in message.get("toolsAdded", [])}
check("E description lists the agents",
      "web: Searches the web and reads pages, then answers with the sources it used" in declared.get("subagent", ""),
      json.dumps(declared.get("subagent")))
check("F guideline", "Use subagent with the web agent for questions that need several pages read." in system_text(entries),
      system_text(entries))

entries, _ = run([{"name": "subagent", "arguments": {"agent": "all", "task": "old mills"}}])
text, error = tool_result(entries)
tools = report(text).get("tools", [])
check("G agent without a tools line gets the session's tools but not subagent",
      not error and "read" in tools and "web_search" in tools and "subagent" not in tools, text)
session, agent = system_text(entries), report(text).get("system", "")
check("H1 agent gets no project files", "CONTEXT MARKER" in session and agent and "CONTEXT MARKER" not in agent, agent)
check("H2 agent gets no skills", "SKILL MARKER" in session and agent and "SKILL MARKER" not in agent, agent)

text, error = subagent("web", "old mills", mode="long")
check("I1 long answer cut", not error and text.startswith("web #1: " + "x" * 50_000) and "x" * 50_001 not in text
      and text.endswith("[answer cut at 50,000 characters]"), text[-100:])

text, error = subagent("web", "old mills", env={"SCRIPTED_PROVIDER": "team/scripted"},
                       model=("--provider", "team/scripted", "--model", "model"))
check("J1 provider name with a slash", not error and report(text).get("model") == "team/scripted/model", text)

text, error = subagent("web", "old mills", ("--thinking", "high"))
check("K1 session's thinking level", not error and report(text).get("thinking") == "high", text)

text, error = subagent("empty", "old mills")
got = report(text)
check("L1 empty model and tools lines count as missing",
      not error and got.get("model") == "scripted/model" and "read" in got.get("tools", []), text)

text, error = subagent("worker", "old mills")
got = report(text)
check("W1 worker gets every tool of the session but subagent",
      not error and {"bash", "read", "edit", "write", "web_search"} <= set(got.get("tools", []))
      and "subagent" not in got.get("tools", []) and "Reply briefly with what you did" in got.get("system", ""), text)

shutil.rmtree(tmp)
sys.exit(0 if all(results) else 1)
