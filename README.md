# Modal-PI

Modal-PI is my interpretation of [Pi](https://github.com/earendil-works/pi), a coding agent for the terminal, as a modal agent inspired by Vim. It has two modes. Normal mode is for entering commands and navigating the model's transcript. Insert mode is for writing prompts. A session starts in normal mode: press `i` to write a prompt and Esc to return.

## Human-agent contract

The [contract](contract/human-agent-contract.md) defines the terms of interaction between the human and the agent, in favour of an agent with a minimal and educational approach. Modal-PI adds it to Pi's system prompt. Under the contract, the agent looks for the simplest solution, keeps its answers short and names its sources. It offers to work through a problem with you, so that you learn to solve it yourself, and it asks before it changes anything.

## Features

- Several sessions can run at once, and a session keeps running after you detach from it or close the terminal. Run `pi` to start or reattach a session, and `/sessions` to switch.
- `/workspace <path>` moves a session to another folder and keeps the conversation.
- `/files` browses the workspace and `/diff` shows uncommitted Git changes. Both are read-only.
- The agent can search the web and read web pages and PDFs.
- The agent can hand a task to a subagent, which works in its own context and returns only its answer. The `web` subagent researches online and cites its sources. The `worker` subagent does any other task.
- `/review` lists issues in uncommitted changes. `/commit` writes a commit message for the staged changes and waits for your approval before committing.
- `/personality <name>` gives a session additional rules of conduct.

Run `/help` for all keys and commands.

## Install

You need Linux with systemd, Pi, Bash, npm, curl, Python 3 and shpool. The PDF tools also need `poppler-utils`.

```bash
git clone https://github.com/AhmedKishki/Modal-PI.git
cd Modal-PI
./install.sh
source ~/.bashrc
```

The install script:

- installs uv and llama.cpp if they are missing
- registers Modal-PI with Pi and turns on Pi's `grep`, `find` and `ls` tools
- limits Pi's memory and gives other programs priority for the CPU
- adds a llama.cpp service, which starts only when Pi needs a local model
- adds a line to `~/.bashrc` so that `pi` opens the session launcher

[Read more](docs/)
