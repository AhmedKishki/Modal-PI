# Resources

## Caps

The [live session launcher](live.md) puts each Pi in `pi.slice` along with everything it runs. The installed `systemd/pi.slice` unit sets these caps:

- `CPUWeight=idle`: pi gets CPU time only when nothing else wants it.
- `MemoryHigh=40%`: above 40% of RAM, the kernel slows pi down and reclaims its memory.
- `MemoryMax=50%`: at 50% of RAM, the kernel kills a process in the slice.
- `MemorySwapMax=0`: the slice does not swap.
- `TasksMax=5%`: at most 5% of the system's task limit.

The launcher runs Pi at nice 19. The shpool daemon is separate from the Pi scopes.

`/quit-all` (`extensions/quit.ts`) quits every pi session in the slice and everything they run. The TUI asks for confirmation with **cancel** selected. Noninteractive use is unchanged.

`systemd/llama.service` runs the llama.cpp router (`llama serve`, port 9931) in the slice from login on, so `/quit-all` stops it too. `systemctl --user start llama.service` starts it again.

## Footer

`extensions/resources.ts` uses one lowercase footer line for the [sessions count](live.md), free resources, model, thinking level and context usage, for example `sessions 2 · ram 12.4 gib · cpu 84% · model · off · ctx 24%`. The active editor window carries the mode label (`normal` or `insert`) in its bottom-right corner. The session picker supplies the count; the footer does not count status files. Resources update every 5 seconds and are the first fields dropped when the terminal narrows. In fullscreen, click **sessions N** to switch, or click the model or thinking level to change it.

- `ram`: available memory, no more than `pi.slice` has left under its cap.
- `cpu`: idle share of all CPUs.
- `vram`: free memory of NVIDIA GPUs, shown when `nvidia-smi` runs.

## Test

```bash
python3 test/resources.py
python3 test/quit.py
python3 test/reading.py
```
