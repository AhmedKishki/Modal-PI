/**
 * One-line footer with session, model, and thinking controls. Resource samples refresh every 5 seconds.
 *
 * RAM: MemAvailable, no more than pi.slice has left under its MemoryMax.
 * CPU: idle share of all CPUs since the last update.
 * VRAM: free memory of all NVIDIA GPUs, shown when nvidia-smi runs.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import { CustomEditor, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type Component, type TUI, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { navigationState } from "./navigation.ts";

const INTERVAL_MS = 5000;
const GIB = 1024 ** 3;

const read = (file: string) => readFileSync(file, "utf8");

/** The pi.slice folder under /sys/fs/cgroup, when pi runs in it. */
export function sliceDir(): string | undefined {
	const path = /^0::(.*\/pi\.slice)\//m.exec(read("/proc/self/cgroup"))?.[1];
	return path && join("/sys/fs/cgroup", path);
}

/** Processes in a control group and in every group below it. A group may exit during the walk. */
export function slicePids(dir: string): number[] {
	try {
		const pids = read(join(dir, "cgroup.procs")).trim().split(/\s+/).filter(Boolean).map(Number);
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			if (entry.isDirectory()) pids.push(...slicePids(join(dir, entry.name)));
		}
		return pids;
	} catch {
		return [];
	}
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

type Part = { text: string; click?: () => void };
const SEPARATOR = " · ";

function lineWidth(parts: Part[]): number {
	return parts.reduce((sum, part) => sum + visibleWidth(part.text), 0) + (parts.length - 1) * SEPARATOR.length;
}

export default function (pi: ExtensionAPI) {
	let timer: ReturnType<typeof setInterval> | undefined;
	let redraw: (() => void) | undefined;
	pi.on("model_select", () => redraw?.());
	pi.on("thinking_level_select", () => redraw?.());

	pi.on("session_start", (_event, ctx) => {
		// Print and JSON mode, and so every subagent, have no footer: nothing to update there.
		if (!ctx.hasUI) return;
		clearInterval(timer);
		const slice = sliceDir();
		let last: [number, number] = [0, 0];
		let nvidia = true;
		let sessionCount = 1;
		let resources: string[] = [];

		if (ctx.mode === "tui") ctx.ui.setFooter((tui, theme) => {
			redraw = () => tui.requestRender();
			let hits: { start: number; end: number; click: () => void }[] = [];
			let pickingThinking = false;

			function openModelPicker() {
				// Invoke the app action rather than submitting /model and clearing the draft.
				const editor = (tui as TUI & { getFocusedComponent?(): Component | null }).getFocusedComponent?.();
				const select = editor instanceof CustomEditor && editor.actionHandlers.get("app.model.select");
				if (select) select();
				else ctx.ui.notify("Use /model to select a model.", "info");
			}

			async function openThinkingPicker() {
				if (pickingThinking || !ctx.model) return;
				pickingThinking = true;
				try {
					const levels = getSupportedThinkingLevels(ctx.model);
					const selected = await ctx.ui.select(`Thinking level (current: ${pi.getThinkingLevel()})`, levels);
					const level = levels.find((candidate) => candidate === selected);
					if (level) pi.setThinkingLevel(level);
				} finally {
					pickingThinking = false;
				}
			}

			return {
				invalidate() {},
				render(width) {
					const sessions: Part = { text: `sessions ${sessionCount}`, click: () => pi.sendUserMessage("/sessions", { expandPromptTemplates: true }) };
					const navState = navigationState();
					const nav: Part[] = navState.active ? [{ text: navState.searching ? `search ${navState.query}`.trimEnd() : "nav" }] : [];
					const metrics: Part[] = resources.map((text) => ({ text }));
					const model: Part = { text: (ctx.model?.name || ctx.model?.id || "no model").toLowerCase().replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, " "), click: openModelPicker };
					const thinking: Part = { text: pi.getThinkingLevel().toLowerCase(), click: () => void openThinkingPicker() };
					const percent = ctx.getContextUsage()?.percent;
					const context: Part = { text: `ctx ${percent == null ? "–" : `${Math.round(percent)}%`}` };
					const parts = () => [sessions, ...nav, ...metrics, model, thinking, context];
					while (metrics.length && lineWidth(parts()) > width) metrics.pop();
					const overflow = lineWidth(parts()) - width;
					if (overflow > 0) model.text = truncateToWidth(model.text, Math.max(1, visibleWidth(model.text) - overflow));
					hits = [];
					let start = 0;
					const line = parts().map(({ text, click }) => {
						const end = start + visibleWidth(text);
						if (click) hits.push({ start, end: Math.min(end, width), click });
						start = end + SEPARATOR.length;
						return theme.fg(click ? "accent" : "dim", text);
					}).join(theme.fg("dim", SEPARATOR));
					return [truncateToWidth(line, width)];
				},
				handleMouse(event) {
					if (event.type !== "click" || event.button !== "left") return;
					const hit = hits.find(({ start, end }) => start <= event.x && event.x < end);
					if (!hit) return;
					hit.click();
					return { handled: true };
				},
			};
		});

		const update = async () => {
			try {
				const [idle, total] = cpuTimes();
				const free = [`ram ${(freeRam(slice) / GIB).toFixed(1)} gib`, `cpu ${Math.round((100 * (idle - last[0])) / (total - last[1]))}%`];
				last = [idle, total];
				if (process.env.PI_LIVE_DIR) {
					try {
						const files = readdirSync(process.env.PI_LIVE_DIR).filter((name) => /^pi-[0-9a-f]{12}$/.test(name));
						sessionCount = Math.max(1, files.length);
					} catch { /* Keep the previous count while the state folder is unavailable. */ }
				}
				// Publish the initial sample without waiting for the optional GPU query.
				resources = free;
				redraw?.();
				if (nvidia) {
					const result = await pi.exec("nvidia-smi", ["--query-gpu=memory.free", "--format=csv,noheader,nounits"]);
					// Without nvidia-smi the call fails once and is not made again.
					nvidia = result.code === 0;
					const mib = result.stdout.split("\n").filter(Boolean).reduce((sum, line) => sum + Number(line), 0);
					if (nvidia) free.push(`vram ${(mib / 1024).toFixed(1)} gib`);
				}
				if (ctx.mode === "tui") redraw?.();
				else {
					const count = slice ? new Set(slicePids(slice)).size : 0;
					const prefix = slice ? `processes ${count} · ` : "";
					ctx.ui.setStatus("resources", `${prefix}free: ${free.join(", ")}`);
				}
			} catch {
				// A group can end while it is being read; the next update reads again.
			}
		};
		update();
		timer = setInterval(update, INTERVAL_MS);
	});

	pi.on("session_shutdown", () => {
		clearInterval(timer);
		redraw = undefined;
	});
}
