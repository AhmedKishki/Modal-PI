# Subagent

`subagent`, in `extensions/subagent.ts`, hands a task to an agent: a separate `pi -p` in the session's folder, with its own context, instructions and tools. It returns the agent's final answer, up to 50,000 characters.

- The agent gets no project files (`AGENTS.md`, `CLAUDE.md`) and no skills.
- Tools: the agent's tools that are on in the session, never `subagent`.
- Model: the agent's `model`, otherwise the session's model at the session's thinking level.
- Calls are numbered in turn, `web #1`, `worker #2`, …, and the answer starts with the number.
- Calls run one at a time. Esc stops the running agent.

## Agents

Each agent is a file, `agents/<name>.md`, read when pi starts and on `/reload`:

```markdown
---
name: web
description: Searches the web and reads pages, then answers with the sources it used
tools: web_search, web_fetch
---
<instructions, added to the agent's system prompt>
```

- `tools`: tool names, separated by commas. Without it, the agent gets every tool that is on in the session.
- `model`: `provider/id`, optional.

Agents:

- `web`: searches and reads the web, then answers with its sources.
- `worker`: does a task with every tool that is on in the session.

## Test

```bash
python3 test/subagent.py
```
