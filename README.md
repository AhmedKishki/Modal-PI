# pi-loadout

A modal agent loadout for Pi, borrowing from Vim.

## Features

### Normal and insert modes

Normal mode is for navigating, searching, and copying transcript text, and for running Pi and shell commands. Insert mode is for writing prompts. Each mode keeps its own draft and cursor.

### Live sessions

Run several Pi sessions and switch between them in one terminal. Sessions keep running when you detach or close the terminal. Saved conversations can be resumed from history.

### Workspace and Git

Move a conversation to another working directory. Browse files and inspect staged, unstaged, and untracked changes in read-only views while Pi works.

### Web and PDF tools

Web search returns titles, links, and snippets. Pi can also read web pages as text and extract text from selected pages of local or online PDFs.

### Subagents

The `web` agent researches and reports its sources. The `worker` handles other tasks. Each works in a separate context and returns only its final answer to the main agent.

### Prompt templates

Review uncommitted changes with file and line references. Draft a commit message from staged changes and approve it before Pi commits.

### Personalities

Set response rules for a session, such as keeping replies short and direct. Pi restores those rules when you resume the conversation.

### Resource limits

Live sessions run at low CPU priority. They share a RAM cap of 50% of system memory, have a task limit, and cannot use swap.

### Human-agent contract

The contract manages the terms of the agent and human interaction, keeping the interaction focused on human empowerment.

Run `/help` for shortcuts. [Read more about the features](docs/).

## Install

- Requires Linux, systemd user services, Bash, Pi, npm, curl, Python 3 with curses and shpool (tested: 0.11.8).
- PDFs require `poppler-utils`.

```bash
git clone https://github.com/AhmedKishki/pi-loadout.git
cd pi-loadout
./install.sh
source ~/.bashrc
```
