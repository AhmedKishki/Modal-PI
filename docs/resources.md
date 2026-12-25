# Resources

## Caps

`systemd/pi.slice` holds every pi session started with the `pi` shell function, and everything those sessions run:

- `CPUWeight=idle`: pi gets CPU time only when nothing else wants it.
- `MemoryHigh=40%`: above 40% of RAM, the kernel slows pi down and reclaims its memory.
- `MemoryMax=50%`: at 50% of RAM, the kernel kills a process in the slice.
- `MemorySwapMax=0`: the slice does not swap.
- `TasksMax=5%`: at most 5% of the system's task limit.

The function runs pi at nice 19, the lowest CPU and disk priority.

`/quit-all` (`extensions/quit.ts`) quits every pi session in the slice and everything they run.

`systemd/llama.service` runs the llama.cpp router (`llama serve`, port 9931) in the slice from login on, so `/quit-all` stops it too. `systemctl --user start llama.service` starts it again.

## Footer

`extensions/resources.ts` uses one footer line for the process count, free resources, model, thinking level, and context usage. Resources update every 5 seconds and are the first fields dropped when the terminal narrows. In fullscreen, click the model or thinking level to change it, or use `/model` and `/thinking` from the keyboard.

- Processes: live members of `pi.slice` when Pi runs in it. This counts helpers, not just Pi sessions.
- RAM: available memory, no more than `pi.slice` has left under its cap.
- CPU: idle share of all CPUs.
- VRAM: free memory of NVIDIA GPUs, shown when `nvidia-smi` runs.

## Process panel

Click the process count in fullscreen or run `/processes`. The panel opens over the right side of the terminal and takes a snapshot of **Live** processes and saved **History**. Click a row to inspect it. Use **Tab** to change tabs, **↑/↓** and **Enter** to select, and **Esc** to go back or close.

- **Live:** inspect Pi processes and helpers in the slice. When Pi is inside tmux, **Switch** focuses another Pi on the same tmux server without stopping either process. To start that setup, run `tmux new-session -A -s pi` and start Pi in each tmux window.
- **History:** inspect saved sessions and choose **Resume** or **Rename**. This is saved conversation history, not a log of exited OS processes. A saved session can also be open in another Pi; use **Live** rather than resuming it twice.

## Test

```bash
python3 test/resources.py
python3 test/quit.py
```
