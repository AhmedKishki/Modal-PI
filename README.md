# Modal-PI

Modal-PI is my interpretation of [Pi](https://github.com/earendil-works/pi), a coding agent CLI, as a modal agent. It is a Pi package of extensions, prompt templates and subagents, with a session launcher and systemd resource limits.

Modal means Pi's interface has a normal mode and an insert mode, as Vim does. Normal mode is for navigating, searching and copying transcript text, and for running Pi and shell commands: `j` moves the cursor down the transcript and `/` starts a Pi command. Insert mode is for writing prompts: `j` and `/` are characters typed into the prompt. A session starts in normal mode. A mistyped command in normal mode gives an error, where stock Pi would send it to the model as a prompt. A prompt that begins with `/` or `!` in insert mode reaches the agent as written. Each mode keeps its own draft and cursor. After you send a prompt, the normal mode cursor goes to the start of the reply.

## Features

- **Live sessions.** Several Pi sessions run at the same time, each as a separate Pi process. A picker switches the terminal to another live session or resumes a saved conversation. A session keeps running after its terminal detaches or closes. A reboot ends every session.
- **Workspace and Git.** A session can move to another working directory and keep its conversation. A file viewer shows the files of the workspace, and a diff viewer shows the staged, unstaged and untracked changes. Both viewers are read-only and stay usable while the agent is working.
- **Web and PDF tools.** `web_search` gives the agent up to 10 search results, each with title, URL and snippet. `web_fetch` returns a web page as Markdown, or the text of up to 20 pages of an online PDF. `pdf_reader` returns the text of up to 20 pages of a local PDF.
- **Subagents.** The main agent can hand a task to a subagent. A subagent is a separate Pi process that sees only the task text, not the conversation, and returns only its final answer. The `web` subagent searches the web, reads pages and names the URL of every source in the answer. The `worker` subagent does any other task with every tool that is enabled in the session.
- **Prompt templates.** `/review` asks the agent to review the uncommitted changes, for correctness unless the user names another focus, to list each issue with file and line and to change no file. `/commit` asks the agent to write a commit message for the staged changes and to wait for the user's approval before committing.
- **Personalities.** A personality is a file of rules added to the end of Pi's system prompt for one session. The bundled personality, `abas`, tells the agent to be minimal and direct and to ask when a prompt is unclear. Resuming a session restores its personality.
- **Resource limits.** All live sessions, with the commands they start, run in one systemd slice. The slice gets CPU time only when no process outside the slice needs the CPU. The slice may use at most 50% of the RAM, no swap and at most 5% of the system's task limit.

Run `/help` for the keys and commands. [Read more about the features](docs/).

## Human-agent contract

An extension adds the text of `contract/human-agent-contract.md` to Pi's system prompt before every agent run. The contract directs the agent's capabilities in the service of the human. The agent asks the user before any change, such as editing a file, committing or pushing. The agent answers from named sources, and tells the user when the agent finds no source. With every request, the agent offers to solve the problem collaboratively, so that the user learns to solve it.

## Install

Requirements: Linux with a systemd user session, Bash, Pi, npm, curl, shpool (tested with 0.11.8) and Python 3 with the curses module. The PDF tools also need `poppler-utils`.

```bash
git clone https://github.com/AhmedKishki/Modal-PI.git
cd Modal-PI
./install.sh
source ~/.bashrc
```

`install.sh` makes these changes:

- installs uv and llama.cpp, each with its own install script, unless already installed
- installs the npm dependencies and registers this folder as a Pi package
- enables Pi's `grep`, `find` and `ls` tools in Pi's `settings.json`
- links `systemd/pi.slice` and enables `systemd/llama.service`; the service runs the llama.cpp router now and at every login
- adds one line to `~/.bashrc`, so that the bare command `pi` opens the session launcher

Running `install.sh` a second time changes nothing.
