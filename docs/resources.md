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

`extensions/resources.ts` shows what is free, every 5 seconds:

```text
3 processes · free: RAM 13.2 GiB, CPU 87%, VRAM 7.8 GiB
```

- Processes: in `pi.slice`, shown when pi runs in it.
- RAM: available memory, no more than `pi.slice` has left under its cap.
- CPU: idle share of all CPUs.
- VRAM: free memory of NVIDIA GPUs, shown when `nvidia-smi` runs.

## Test

```bash
python3 test/resources.py
python3 test/quit.py
```
