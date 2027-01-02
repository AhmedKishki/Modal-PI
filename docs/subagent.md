# Subagent

`subagent`, in `extensions/subagent.ts`, hands a task to an agent: a separate Pi in JSON mode, in the session's folder, with its own context, instructions and tools. It returns the agent's final answer, up to 50,000 characters.

Press **Ctrl+O** to expand a running subagent and see its calls, results and replies. The activity view keeps recent excerpts in the current terminal; the parent model and saved result still get only the final answer.

- The agent gets no project files (`AGENTS.md`, `CLAUDE.md`) and no skills.
- Tools: the tools named in the agent's file, if the session has them on. Never `subagent` or `questionnaire`.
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

- `tools`: tool names, separated by commas. Without it, the agent gets every other tool that is on in the session.
- `model`: `provider/id`, optional.

Agents:

- `web`: searches and reads the web, then answers with its sources.
- `worker`: does a task with every other tool that is on in the session.

## Test

```bash
python3 test/subagent.py
```
