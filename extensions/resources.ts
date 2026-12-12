/**
 * Resources: a footer entry with what the machine has free, updated every 5 seconds.
 *
 *   3 processes · free: RAM 13.2 GiB, CPU 87%, VRAM 7.8 GiB
 *
 * Processes: in pi.slice, shown when pi runs in it.
 * RAM: MemAvailable, no more than pi.slice has left under its MemoryMax.
 * CPU: idle share of all CPUs since the last update.
 * VRAM: free memory of all NVIDIA GPUs, shown when nvidia-smi runs.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const INTERVAL_MS = 5000;
const GIB = 1024 ** 3;

const read = (file: string) => readFileSync(file, "utf8");

/** The pi.slice folder under /sys/fs/cgroup, when pi runs in it. */
function sliceDir(): string | undefined {
	const path = /^0::(.*\/pi\.slice)\//m.exec(read("/proc/self/cgroup"))?.[1];
	return path && join("/sys/fs/cgroup", path);
}

/** Processes in a control group and in every group below it. */
function countProcesses(dir: string): number {
	let count = read(join(dir, "cgroup.procs")).split("\n").filter(Boolean).length;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.isDirectory()) count += countProcesses(join(dir, entry.name));
	}
	return count;
}

/** Free RAM in bytes: MemAvailable, no more than the slice has left under its MemoryMax. */
function freeRam(slice: string | undefined): number {
	const available = Number(/^MemAvailable:\s+(\d+) kB/m.exec(read("/proc/meminfo"))?.[1]) * 1024;
	const max = slice ? read(join(slice, "memory.max")).trim() : "max";
	if (max === "max") return available;
	return Math.min(available, Number(max) - Number(read(join(slice!, "memory.current"))));
}

/** Idle and total time of all CPUs since boot: the first line of /proc/stat, user to steal. */
function cpuTimes(): [number, number] {
	const times = read("/proc/stat").split("\n")[0].trim().split(/\s+/).slice(1, 9).map(Number);
	return [times[3] + times[4], times.reduce((sum, time) => sum + time, 0)];
}

export default function (pi: ExtensionAPI) {
	let timer: ReturnType<typeof setInterval> | undefined;

	pi.on("session_start", (_event, ctx) => {
		// Print and JSON mode, and so every subagent, have no footer: nothing to update there.
		if (!ctx.hasUI) return;
		clearInterval(timer);
		const slice = sliceDir();
		let last: [number, number] = [0, 0];
		let nvidia = true;

		const update = async () => {
			try {
				const [idle, total] = cpuTimes();
				const free = [`RAM ${(freeRam(slice) / GIB).toFixed(1)} GiB`, `CPU ${Math.round((100 * (idle - last[0])) / (total - last[1]))}%`];
				last = [idle, total];
				if (nvidia) {
					const result = await pi.exec("nvidia-smi", ["--query-gpu=memory.free", "--format=csv,noheader,nounits"]);
					// Without nvidia-smi the call fails once and is not made again.
					nvidia = result.code === 0;
					const mib = result.stdout.split("\n").filter(Boolean).reduce((sum, line) => sum + Number(line), 0);
					if (nvidia) free.push(`VRAM ${(mib / 1024).toFixed(1)} GiB`);
				}
				const count = slice ? countProcesses(slice) : 0;
				const processes = slice ? `${count} process${count === 1 ? "" : "es"} · ` : "";
				ctx.ui.setStatus("resources", `${processes}free: ${free.join(", ")}`);
			} catch {
				// A group can end while it is being read; the next update reads again.
			}
		};
		update();
		timer = setInterval(update, INTERVAL_MS);
	});

	pi.on("session_shutdown", () => clearInterval(timer));
}
