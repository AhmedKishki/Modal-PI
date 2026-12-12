# Subagent

One tool, `subagent`, in `extensions/subagent.ts`. It hands a task to an agent: a separate pi with its own context, instructions and tools, which returns only its final answer.

## subagent

- Input: `agent` and `task`.
- Runs `pi -p --no-session --no-context-files --no-skills --provider <provider> --model <model> --tools <tools> --append-system-prompt <instructions> "Task: <task>"` in the session's folder and returns the agent's final answer, up to 50,000 characters.
- The agent works from its task alone: it gets no project files (`AGENTS.md`, `CLAUDE.md`) and no skills.
- Tools: the agent's tools that are on in the session. `subagent` itself is never among them.
- Model: the agent's `model`, otherwise the session's model at the session's thinking level.
- Calls are numbered in turn: `web #1`, `worker #2`, … pi shows the number while the agent runs, and the answer starts with it.
- Calls run one at a time. Esc stops the running agent.
- The system prompt tells the model to use the web agent for questions that need several pages read.

## Agents

Each agent is one file, `agents/<name>.md`. Adding a file adds an agent.

```markdown
---
name: web
description: Searches the web and reads pages, then answers with the sources it used
tools: web_search, web_fetch
---
<instructions, added to the agent's system prompt>
```

- `tools`: tool names, separated by commas. Without it, or empty, the agent gets every tool that is on in the session.
- `model`: `provider/id`, optional; empty counts as missing.
- The tool's description lists every agent with its description. Agent files are read when pi starts and on `/reload`.
- A file whose frontmatter does not parse is left out, with a warning that names it.

Agents:

- `web`: searches the web and reads pages, then answers with the URLs it used. Tools: `web_search`, `web_fetch`.
- `worker`: does a task with every tool that is on in the session, then reports what it did.

## Test

```bash
python3 test/subagent.py
```

The test runs pi with a scripted model (`test/scripted-model.ts`) that plays both the session and the agent, so it needs no model or internet.
