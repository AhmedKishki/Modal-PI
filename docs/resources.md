# Resources

## Caps

The [live session launcher](live.md) puts each Pi in `pi.slice` along with everything that Pi starts. The installed `systemd/pi.slice` unit sets these caps:

- `CPUWeight=idle`: pi gets CPU time only when nothing else wants it.
- `MemoryHigh=40%`: above 40% of RAM, the kernel slows pi down and reclaims its memory.
- `MemoryMax=50%`: at 50% of RAM, the kernel kills a process in the slice.
- `MemorySwapMax=0`: the slice does not swap.
- `TasksMax=5%`: at most 5% of the system's task limit.

The launcher runs Pi at nice 19. `pi` with arguments or pipes also runs in `pi.slice` at nice 19. `command pi` runs outside the slice, without these caps. The shpool daemon is separate from the Pi scopes.

`/quit-all` (`extensions/quit.ts`) quits every pi session in the slice and everything they run. The TUI asks for confirmation with **cancel** selected. Outside the TUI, `/quit-all` stops the slice without asking.

`systemd/llama.service` runs the llama.cpp router (`llama serve`, port 9931) in the slice. It does not start at login. `extensions/llama.ts` starts it before a request to a model on this router, and before `/llama` and `/login llama.cpp` in normal mode. It then runs until `/quit-all`, logout or `systemctl --user stop llama.service`.

## Footer

`sessions 2 · pi-loadout · diff +42 -18 · model · off · ctx 24%`

- Click **sessions N** to [switch sessions](live.md). Click the model or thinking level to change it.
- Click the workspace name (`/files`) to browse directories and read numbered lines. Browsing leaves Pi's working directory unchanged.
- Click **diff +N -N** (`/diff`) to read the patch for each file. Green counts additions and red counts deletions. The totals add staged changes, unstaged changes and untracked files under the workspace that Git does not ignore.
- Git totals and free NVIDIA VRAM update every five seconds. VRAM appears only when `nvidia-smi` works and the line has room.

Both viewers are read-only. Pi keeps working. Neither viewer adds messages to the transcript or model context.

- Use arrows or `hjkl`, `gg` / `G` and PageUp / PageDown to move. Click or press Enter to open a file, including from a diff. Esc goes back.
- Press `?` to search filenames recursively or filter lines in the open file or diff. Use ↑/↓ and Enter to jump.
- Press `v` to start a selection, move, then press `y` to copy. Press `r` to refresh the viewer.
- Binary files show no text. A viewer shows at most 200,000 lines. Files can be up to 8 MiB. Each Git result and the combined untracked preview can be up to 16 MiB.
- `…` marks incomplete counts. `–` means Git totals are unavailable.

RPC clients receive free RAM (limited by `pi.slice`), idle CPU and available VRAM in the `resources` status.

## Test

```bash
python3 test/resources.py
python3 test/viewer.py
python3 test/quit.py
python3 test/llama.py
python3 test/reading.py
```
