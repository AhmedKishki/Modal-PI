# Resources

## Caps

`systemd/pi.slice` holds every pi session started with the `pi` shell function, and everything those sessions run:

- `CPUWeight=idle`: pi gets CPU time only when nothing else wants it.
- `MemoryHigh=40%`: above 40% of RAM, the kernel slows pi down and reclaims its memory.
- `MemoryMax=50%`: at 50% of RAM, the kernel kills a process in the slice.
- `MemorySwapMax=0`: the slice does not swap.
- `TasksMax=5%`: at most 5% of the system's task limit.

The function starts pi in the slice at nice 19, the lowest CPU and disk priority:

```bash
pi() { systemd-run --user --scope --quiet --slice=pi.slice nice -n 19 pi "$@"; }
```

`systemctl --user status pi.slice` lists the processes in the slice, with their memory and CPU time.
`/quit-all` (`extensions/quit.ts`) quits every pi session in the slice and everything they run, then this pi. If `systemctl` fails, pi shows its error and stays open.

## Footer

`extensions/resources.ts` shows what is free, every 5 seconds:

```text
3 processes · free: RAM 13.2 GiB, CPU 87%, VRAM 7.8 GiB
```

- Processes: in `pi.slice`, shown when pi runs in it.
- RAM: available memory, no more than `pi.slice` has left under its cap.
- CPU: idle share of all CPUs.
- VRAM: free memory of all NVIDIA GPUs, from `nvidia-smi`, shown when `nvidia-smi` runs.

The footer runs only in sessions that show one, not in print mode or in subagents.

## Test

```bash
python3 test/resources.py
python3 test/quit.py
```
